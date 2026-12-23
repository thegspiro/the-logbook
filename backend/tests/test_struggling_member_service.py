"""
Tests for the struggling-member detection service
(app/services/struggling_member_service.py).

Covers the three flagging rules (deadline proximity, behind pace, stalled
requirements — including the naive-datetime regression), severity ranking,
and the deadline-warning dedup window. DB mocked; no MySQL.
"""

from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.struggling_member_service import StrugglingMemberService


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date and zone; answer with UTC so the
    date.today()-relative fixtures here keep meaning what they say."""
    from zoneinfo import ZoneInfo

    monkeypatch.setattr(
        "app.services.struggling_member_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )
    monkeypatch.setattr(
        "app.services.struggling_member_service.resolve_scheduling_timezone",
        AsyncMock(return_value=ZoneInfo("UTC")),
    )


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


def _one(item):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=item))


def _enrollment(**kw):
    return SimpleNamespace(
        id=kw.get("id", "enr-1"),
        user_id="u1",
        program_id="prog-1",
        status="active",
        progress_percentage=kw.get("progress", 10.0),
        target_completion_date=kw.get("target"),
        enrolled_at=kw.get("enrolled_at"),
        # Pace is measured from the current recert cycle when one is active;
        # default None falls back to enrolled_at (the common case here).
        cycle_started_at=kw.get("cycle_started_at"),
        # Alert-throttle timestamp; None = never alerted (no cooldown).
        struggling_alert_sent_at=kw.get("struggling_alert_sent_at"),
        deadline_warning_sent=kw.get("warn_sent", False),
        deadline_warning_sent_at=kw.get("warn_sent_at"),
    )


@pytest.fixture(autouse=True)
def _quiet_notifications(monkeypatch):
    import app.services.notifications_service as notifications_service

    monkeypatch.setattr(
        notifications_service,
        "NotificationsService",
        MagicMock(return_value=MagicMock(log_notification=AsyncMock())),
    )


def _froms(statement):
    get_froms = getattr(statement, "get_final_froms", None)
    return {getattr(f, "name", None) for f in (get_froms() if get_froms else [])}


class TestDetectAndNotify:
    def _db_for(
        self, enrollment, in_progress=None, officers=None, requirement_names=None
    ):
        user = SimpleNamespace(full_name="Jane Smith", display_name="Jane Smith")
        program = SimpleNamespace(name="FF1 Program")
        queue = [
            _scalars([enrollment]),
            _scalars(in_progress or []),
            _one(user),
            _one(program),
            _scalars(officers or []),  # _get_training_officers roster
        ]
        db = MagicMock()
        db.requirement_queries = []

        # The requirement-name lookup is answered wherever it falls in the
        # sequence, so the other tests do not depend on whether it runs.
        async def execute(statement, *args, **kwargs):
            if "training_requirements" in _froms(statement):
                db.requirement_queries.append(statement)
                return MagicMock(
                    all=MagicMock(return_value=list(requirement_names or []))
                )
            return queue.pop(0)

        db.execute = AsyncMock(side_effect=execute)
        db.commit = AsyncMock()
        return db

    async def test_flags_approaching_deadline(self):
        enrollment = _enrollment(target=date.today() + timedelta(days=10), progress=40)
        svc = StrugglingMemberService(self._db_for(enrollment))
        out = await svc.detect_and_notify("org")
        assert out["members_flagged"] == 1
        member = out["flagged_members"][0]
        assert any(i["type"] == "deadline_approaching" for i in member["issues"])
        assert member["max_severity"] == "warning"
        assert out["notifications_sent"] == 1

    async def test_critical_when_deadline_within_a_week(self):
        enrollment = _enrollment(target=date.today() + timedelta(days=3), progress=40)
        svc = StrugglingMemberService(self._db_for(enrollment))
        out = await svc.detect_and_notify("org")
        assert out["flagged_members"][0]["max_severity"] == "critical"

    async def test_flags_behind_pace(self):
        enrollment = _enrollment(
            target=date.today() + timedelta(days=40),
            enrolled_at=datetime.now(timezone.utc) - timedelta(days=60),
            progress=10,
        )
        svc = StrugglingMemberService(self._db_for(enrollment))
        out = await svc.detect_and_notify("org")
        types = [i["type"] for i in out["flagged_members"][0]["issues"]]
        assert "behind_pace" in types

    async def test_stalled_requirement_with_naive_timestamp(self):
        # Regression: a naive updated_at previously raised TypeError when
        # subtracted from the aware `now`.
        stalled = SimpleNamespace(
            requirement_id="req-1",
            updated_at=datetime.now() - timedelta(days=45),  # naive on purpose
            created_at=None,
        )
        enrollment = _enrollment(target=None)
        svc = StrugglingMemberService(self._db_for(enrollment, [stalled]))
        out = await svc.detect_and_notify("org")
        member = out["flagged_members"][0]
        assert any(i["type"] == "stalled_requirement" for i in member["issues"])
        # Info-only issues don't trigger notifications.
        assert out["notifications_sent"] == 0

    async def test_a_stalled_requirement_is_named_not_shown_as_its_id(
        self, monkeypatch
    ):
        # NOTIF2-34: the stalled-requirement line went into the member's and
        # the officers' notifications with the requirement's UUID in it.
        import app.services.notifications_service as notifications_service

        log_notification = AsyncMock()
        monkeypatch.setattr(
            notifications_service,
            "NotificationsService",
            MagicMock(return_value=MagicMock(log_notification=log_notification)),
        )
        requirement_id = "6f0c2d4e-1b7a-4c55-9e0f-3a8d2b1c7e90"
        stalled = SimpleNamespace(
            requirement_id=requirement_id,
            updated_at=datetime.now(timezone.utc) - timedelta(days=40),
            created_at=None,
        )
        officer = SimpleNamespace(
            id="officer-1", roles=[SimpleNamespace(slug="training_officer")]
        )
        enrollment = _enrollment(target=date.today() + timedelta(days=10), progress=40)
        db = self._db_for(
            enrollment,
            [stalled],
            officers=[officer],
            requirement_names=[(requirement_id, "Hose Advancement")],
        )

        out = await StrugglingMemberService(db).detect_and_notify("org-7")

        assert out["notifications_sent"] == 1
        messages = [
            call.kwargs["log_data"]["message"]
            for call in log_notification.await_args_list
        ]
        assert len(messages) == 2  # the member and the officer
        for message in messages:
            assert "Hose Advancement" in message
            assert requirement_id not in message
        (lookup,) = db.requirement_queries
        compiled = str(lookup.compile(compile_kwargs={"literal_binds": True}))
        assert "training_requirements.organization_id = 'org-7'" in compiled

    async def test_a_stalled_requirement_with_no_name_reads_neutrally(self):
        requirement_id = "0d9e8f7a-6b5c-4d3e-2f1a-0b9c8d7e6f5a"
        stalled = SimpleNamespace(
            requirement_id=requirement_id,
            updated_at=datetime.now(timezone.utc) - timedelta(days=40),
            created_at=None,
        )
        enrollment = _enrollment(target=None)
        db = self._db_for(enrollment, [stalled])

        out = await StrugglingMemberService(db).detect_and_notify("org")

        (issue,) = out["flagged_members"][0]["issues"]
        assert issue["detail"] == (
            "A requirement has had no progress update in 40 days"
        )

    async def test_healthy_enrollment_not_flagged(self):
        enrollment = _enrollment(target=date.today() + timedelta(days=120), progress=80)
        db = MagicMock()
        db.execute = AsyncMock(
            # Enrollments, per-enrollment progress, then the officers roster
            # (queried even when nobody is flagged).
            side_effect=[_scalars([enrollment]), _scalars([]), _scalars([])]
        )
        out = await StrugglingMemberService(db).detect_and_notify("org")
        assert out["members_flagged"] == 0


class TestDeadlineIssueWording:
    @pytest.mark.parametrize(
        ("days", "words"),
        [
            (-5, "Deadline was 5 days ago but only 10% complete"),
            (0, "Deadline is today but only 10% complete"),
            (1, "Deadline in 1 day but only 10% complete"),
        ],
    )
    async def test_near_and_past_deadlines(self, days, words):
        enrollment = _enrollment(target=date.today() + timedelta(days=days))
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[_scalars([enrollment]), _scalars([])]
            + [_one(None), _one(None)]
            + [_scalars([])] * 4
        )
        service = StrugglingMemberService(db)
        service._log = AsyncMock()
        db.commit = AsyncMock()
        out = await service.detect_and_notify("org")
        details = [i["detail"] for i in out["flagged_members"][0]["issues"]]
        assert words in details


class TestDeadlineWarnings:
    def _db(self, enrollments):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_scalars(enrollments))
        db.commit = AsyncMock()
        return db

    async def test_sends_at_warning_thresholds(self):
        enrollment = _enrollment(target=date.today() + timedelta(days=14))
        db = self._db([enrollment])
        out = await StrugglingMemberService(db).send_deadline_warnings("org")
        assert out["warnings_sent"] == 1
        assert enrollment.deadline_warning_sent is True
        db.commit.assert_awaited()

    async def test_a_warning_day_the_sweep_missed_is_sent_late(self):
        enrollment = _enrollment(target=date.today() + timedelta(days=12))
        out = await StrugglingMemberService(
            self._db([enrollment])
        ).send_deadline_warnings("org")
        assert out["warnings_sent"] == 1

    async def test_each_step_is_sent_once(self):
        # Warned six days ago, at 18 days left: that was the 30-day step, and
        # the 14-day one is now due. Tomorrow it is not due again.
        enrollment = _enrollment(
            target=date.today() + timedelta(days=12),
            warn_sent=True,
            warn_sent_at=datetime.now(timezone.utc) - timedelta(days=6),
        )
        service = StrugglingMemberService(self._db([enrollment]))
        assert (await service.send_deadline_warnings("org"))["warnings_sent"] == 1
        assert (await service.send_deadline_warnings("org"))["warnings_sent"] == 0

    async def test_a_notice_that_could_not_be_written_is_tried_again(self):
        enrollment = _enrollment(target=date.today() + timedelta(days=14))
        service = StrugglingMemberService(self._db([enrollment]))
        service._log = AsyncMock(side_effect=RuntimeError("no database"))
        out = await service.send_deadline_warnings("org")
        assert out["warnings_sent"] == 0
        assert enrollment.deadline_warning_sent is False

    @pytest.mark.parametrize(
        ("days", "words"), [(0, "is today and"), (1, "is in 1 day and")]
    )
    async def test_the_last_days_read_correctly(self, days, words):
        enrollment = _enrollment(target=date.today() + timedelta(days=days))
        service = StrugglingMemberService(self._db([enrollment]))
        service._log = AsyncMock()
        await service.send_deadline_warnings("org")
        assert words in service._log.await_args.args[2]["message"]

    async def test_skips_days_before_the_first_warning(self):
        enrollment = _enrollment(target=date.today() + timedelta(days=31))
        out = await StrugglingMemberService(
            self._db([enrollment])
        ).send_deadline_warnings("org")
        assert out["warnings_sent"] == 0

    async def test_the_same_step_is_not_repeated(self):
        enrollment = _enrollment(
            target=date.today() + timedelta(days=5),
            warn_sent=True,
            warn_sent_at=datetime.now(timezone.utc) - timedelta(days=2),
        )
        out = await StrugglingMemberService(
            self._db([enrollment])
        ).send_deadline_warnings("org")
        assert out["warnings_sent"] == 0

    async def test_sends_the_next_step(self):
        enrollment = _enrollment(
            target=date.today() + timedelta(days=7),
            warn_sent=True,
            warn_sent_at=datetime.now() - timedelta(days=10),  # naive — guarded
        )
        out = await StrugglingMemberService(
            self._db([enrollment])
        ).send_deadline_warnings("org")
        assert out["warnings_sent"] == 1


class TestDepartmentCalendar:
    """Deadlines are counted on the department's calendar.

    At 02:30 UTC on Oct 7 it is 10:30 PM on Oct 6 in New York. A deadline of
    Oct 14 is 8 days out for the department (a warning); the UTC date would
    call it 7 and escalate it to critical a day early.
    """

    async def test_days_to_deadline_use_the_departments_date(self, monkeypatch):
        from zoneinfo import ZoneInfo

        from app.services import struggling_member_service as module
        from app.utils import org_timezone

        frozen = datetime(2026, 10, 7, 2, 30, tzinfo=timezone.utc)

        class _Frozen(datetime):
            @classmethod
            def now(cls, tz=None):
                return frozen.astimezone(tz) if tz else frozen.replace(tzinfo=None)

        class _ServerDate(date):
            @classmethod
            def today(cls):
                return frozen.date()

        monkeypatch.setattr(org_timezone, "datetime", _Frozen)
        monkeypatch.setattr(module, "date", _ServerDate, raising=False)
        monkeypatch.setattr(
            module,
            "resolve_scheduling_timezone",
            AsyncMock(return_value=ZoneInfo("America/New_York")),
        )
        enrollment = _enrollment(target=date(2026, 10, 14), progress=40)

        out = await StrugglingMemberService(
            TestDetectAndNotify()._db_for(enrollment)
        ).detect_and_notify("org")

        assert out["flagged_members"][0]["max_severity"] == "warning"
