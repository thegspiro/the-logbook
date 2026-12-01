"""
Struggling-member / deadline alert delivery (previously inert):
  * struggling alerts go to the member AND training officers (not recipient=None)
  * deadline warnings actually emit a notification to the member
  * training officers are resolved by role
DB / notification layer mocked.
"""

from datetime import timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

from app.core.constants import DEFAULT_TRAINING_OFFICER_ROLES
from app.services import notifications_service as notif_mod
from app.services.struggling_member_service import StrugglingMemberService


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


class RecordingSession:
    def __init__(self, results=None):
        self._results = list(results or [])
        self.commit = AsyncMock()

    async def execute(self, *args, **kwargs):
        return self._results.pop(0) if self._results else MagicMock()


def _member_data(user_id="u1"):
    return {
        "enrollment": SimpleNamespace(struggling_alert_sent_at=None),
        "user_id": user_id,
        "member_name": "Jane Recruit",
        "enrollment_id": "enr-1",
        "program_id": "prog-1",
        "program_name": "Recruit School",
        "progress_pct": 20.0,
        "issues": [{"detail": "Deadline in 5 days but only 20% complete"}],
    }


class TestStrugglingNotificationDelivery:
    async def test_notifies_member_and_officers_with_real_recipients(self, monkeypatch):
        mock_log = AsyncMock(return_value=(MagicMock(), None))
        monkeypatch.setattr(
            notif_mod.NotificationsService, "log_notification", mock_log
        )

        svc = StrugglingMemberService(RecordingSession())
        officers = [SimpleNamespace(id="off-1"), SimpleNamespace(id="off-2")]

        await svc._send_struggling_notification("org-1", _member_data("u1"), officers)

        recipients = [
            c.kwargs["log_data"]["recipient_id"] for c in mock_log.await_args_list
        ]
        # Member + two officers, and never a null recipient (the old bug).
        assert recipients == ["u1", "off-1", "off-2"]
        assert None not in recipients

    async def test_officer_who_is_the_member_is_not_double_notified(self, monkeypatch):
        mock_log = AsyncMock(return_value=(MagicMock(), None))
        monkeypatch.setattr(
            notif_mod.NotificationsService, "log_notification", mock_log
        )

        svc = StrugglingMemberService(RecordingSession())
        officers = [
            SimpleNamespace(id="u1")
        ]  # the struggling member is also an officer

        await svc._send_struggling_notification("org-1", _member_data("u1"), officers)

        recipients = [
            c.kwargs["log_data"]["recipient_id"] for c in mock_log.await_args_list
        ]
        assert recipients == ["u1"]  # only the member notification, no officer dupe


class TestDeadlineNotificationDelivery:
    async def test_emits_a_notification_to_the_member(self, monkeypatch):
        mock_log = AsyncMock(return_value=(MagicMock(), None))
        monkeypatch.setattr(
            notif_mod.NotificationsService, "log_notification", mock_log
        )

        program = SimpleNamespace(name="Recruit School")
        enrollment = SimpleNamespace(
            id="enr-1", user_id="u1", program_id="prog-1", progress_percentage=40.0
        )
        svc = StrugglingMemberService(RecordingSession([_one(program)]))

        await svc._send_deadline_notification("org-1", enrollment, days_left=7)

        mock_log.assert_awaited_once()
        log_data = mock_log.await_args.kwargs["log_data"]
        assert log_data["recipient_id"] == "u1"
        assert "7 days" in log_data["message"]


class TestGetTrainingOfficers:
    async def test_filters_by_role_slug(self):
        officer_role = DEFAULT_TRAINING_OFFICER_ROLES[0]
        officer = SimpleNamespace(
            id="off-1", roles=[SimpleNamespace(slug=officer_role)]
        )
        member = SimpleNamespace(id="m-1", roles=[SimpleNamespace(slug="member")])
        svc = StrugglingMemberService(RecordingSession([_scalars([officer, member])]))

        result = await svc._get_training_officers("org-1")

        assert [u.id for u in result] == ["off-1"]


class CapturingSession(RecordingSession):
    """Records each statement so a test can read the SQL it would run."""

    def __init__(self, results=None):
        super().__init__(results)
        self.statements = []

    async def execute(self, statement, *args, **kwargs):
        self.statements.append(str(statement.compile()))
        return await super().execute(statement, *args, **kwargs)


class TestDepartedMembers:
    """Pitfall #32: a member who has left keeps their role and their ACTIVE
    enrollment, so every one of these reads must ask for current members."""

    async def test_the_officer_roster_reads_current_members_only(self):
        session = CapturingSession([_scalars([])])
        await StrugglingMemberService(session)._get_training_officers("org-1")

        assert "users.status IN" in session.statements[0]
        assert "users.deleted_at IS NULL" in session.statements[0]

    async def test_the_struggling_scan_skips_members_who_have_left(self, monkeypatch):
        session = CapturingSession([_scalars([])])
        monkeypatch.setattr(
            "app.services.struggling_member_service.resolve_scheduling_timezone",
            AsyncMock(return_value=timezone.utc),
        )
        await StrugglingMemberService(session).detect_and_notify("org-1")

        assert "users.status IN" in session.statements[0]

    async def test_the_deadline_sweep_skips_members_who_have_left(self, monkeypatch):
        session = CapturingSession([_scalars([])])
        monkeypatch.setattr(
            "app.services.struggling_member_service.resolve_org_today",
            AsyncMock(return_value=None),
        )
        await StrugglingMemberService(session).send_deadline_warnings("org-1")

        assert "users.status IN" in session.statements[0]


class TestOfficerAlertLink:
    async def test_opens_the_programs_enrollments_tab(self, monkeypatch):
        # /training/programs/{id}/enrollments is no page; the program page
        # reads ?tab=enrollments, as the sibling senders already link.
        mock_log = AsyncMock(return_value=(MagicMock(), None))
        monkeypatch.setattr(
            notif_mod.NotificationsService, "log_notification", mock_log
        )
        officers = [SimpleNamespace(id="off-1")]

        await StrugglingMemberService(RecordingSession())._send_struggling_notification(
            "org-1", _member_data("u1"), officers
        )

        officer_call = mock_log.await_args_list[-1]
        assert (
            officer_call.kwargs["log_data"]["action_url"]
            == "/training/programs/prog-1?tab=enrollments"
        )
