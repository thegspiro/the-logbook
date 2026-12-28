"""The request-side pieces of the restricted-event rule, without a database."""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.core.event_audience import EventViewer
from app.mcp.principal import McpPrincipal, event_viewer_for
from app.schemas.event import EventCreate, EventUpdate

pytestmark = pytest.mark.unit

START = datetime(2027, 1, 5, 19, 0, tzinfo=timezone.utc)


def _principal(**overrides):
    values = dict(
        organization_id="org",
        key_id="key",
        key_prefix="lb_",
        issued_by_user_id="member-1",
        access_mode="read_only",
        expose_finance=False,
        expose_medical_screening=False,
    )
    values.update(overrides)
    return McpPrincipal(**values)


class TestConnectionsSeeAsTheirMember:
    def test_a_service_key_sees_no_restricted_meeting(self):
        viewer = event_viewer_for(_principal())

        assert viewer.user_id == ""
        assert viewer.sees_all is False

    def test_an_oauth_member_sees_their_own_audience(self):
        viewer = event_viewer_for(
            _principal(auth_method="oauth", member_permissions=frozenset())
        )

        assert viewer.user_id == "member-1"
        assert viewer.sees_all is False

    def test_an_oauth_events_manager_sees_everything(self):
        viewer = event_viewer_for(
            _principal(
                auth_method="oauth", member_permissions=frozenset({"events.manage"})
            )
        )

        assert viewer.sees_all is True


class TestWhoRunsAMeeting:
    EVENT = SimpleNamespace(organizer_id="host", alternate_organizer_id=None)

    @pytest.mark.parametrize(
        ("viewer", "runs"),
        [
            (EventViewer("host", sees_all=False), True),
            (EventViewer("host", sees_all=False, suspended=True), False),
            (EventViewer("other", sees_all=False), False),
            (EventViewer("other", sees_all=True), True),
            # A service key has no member; a blank must not match an empty slot.
            (EventViewer("", sees_all=False), False),
        ],
    )
    def test_organizers_and_managers_only(self, viewer, runs):
        assert viewer.runs(self.EVENT) is runs


def _create(**extra):
    return EventCreate(
        title="Board",
        event_type="business_meeting",
        start_datetime=START,
        end_datetime=START + timedelta(hours=2),
        **extra,
    )


class TestTheMeetingLink:
    def test_an_https_link_is_kept(self):
        assert (
            _create(
                virtual_meeting_url=" https://meet.example.org/x "
            ).virtual_meeting_url
            == "https://meet.example.org/x"
        )

    @pytest.mark.parametrize(
        "link", ["javascript:alert(1)", "http://meet.example.org/x", "https://"]
    )
    def test_anything_else_is_refused(self, link):
        with pytest.raises(ValidationError, match="https://"):
            _create(virtual_meeting_url=link)

    def test_a_blank_link_clears_it(self):
        assert EventUpdate(virtual_meeting_url="  ").virtual_meeting_url is None

    def test_an_unknown_mode_is_refused(self):
        with pytest.raises(ValidationError, match="attendance_mode"):
            _create(attendance_mode="telepathy")


class TestTheAudienceLists:
    def test_one_member_cannot_be_added_and_removed(self):
        member = uuid.uuid4()
        with pytest.raises(ValidationError, match="both added to and removed"):
            EventUpdate(
                audience_added_member_ids=[member],
                audience_removed_member_ids=[member],
            )

    def test_repeats_are_dropped(self):
        position = uuid.uuid4()
        update = EventUpdate(audience_position_ids=[position, position])

        assert update.audience_position_ids == [position]
