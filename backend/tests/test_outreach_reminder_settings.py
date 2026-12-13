"""The outreach reminders' department settings, and the Completed email's
thank-you (owner decisions, 2026-12-12).

No database: the settings are read from ``organization.settings`` and written
through ``EventSettingsUpdate``, and the closing line is a pure function of the
request's status.
"""

from datetime import date, datetime, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from app.api.v1.endpoints.events import EVENT_SETTINGS_DEFAULTS
from app.schemas.event import EventSettingsUpdate
from app.services.email_template_service import (
    DEFAULT_EVENT_REQUEST_STATUS_HTML,
    DEFAULT_EVENT_REQUEST_STATUS_TEXT,
)
from app.services.event_request_service import request_status_closing
from app.services.guest_headcount_reminder_service import closeout_cutoff
from app.utils.outreach_reminders import (
    DAYS_MAX,
    DAYS_MIN,
    DEFAULTS,
    SETTINGS_KEY,
    outreach_reminder_settings,
)

pytestmark = pytest.mark.unit


def _org(stored):
    return SimpleNamespace(settings={"events": {SETTINGS_KEY: stored}})


class TestReadingTheSettings:
    def test_an_unconfigured_department_gets_both_reminders_on_the_default_days(
        self,
    ):
        config = outreach_reminder_settings(SimpleNamespace(settings=None))
        assert config.unfilled_roles_enabled is True
        assert config.unfilled_roles_days_before == 3
        assert config.closeout_enabled is True
        assert config.closeout_days_after == 1

    def test_stored_values_are_used(self):
        config = outreach_reminder_settings(
            _org(
                {
                    "unfilled_roles_enabled": False,
                    "unfilled_roles_days_before": 7,
                    "closeout_days_after": 2,
                }
            )
        )
        assert config.unfilled_roles_enabled is False
        assert config.unfilled_roles_days_before == 7
        assert config.closeout_enabled is True
        assert config.closeout_days_after == 2

    @pytest.mark.parametrize(
        "stored",
        [
            "nonsense",
            {"unfilled_roles_enabled": "no", "closeout_enabled": 0},
            {"unfilled_roles_days_before": 0, "closeout_days_after": DAYS_MAX + 1},
            {"unfilled_roles_days_before": "3", "closeout_days_after": 1.5},
            {"unfilled_roles_days_before": True},
        ],
    )
    def test_an_unreadable_value_falls_back_to_the_default(self, stored):
        config = outreach_reminder_settings(_org(stored))
        assert config.unfilled_roles_enabled is DEFAULTS["unfilled_roles_enabled"]
        assert config.unfilled_roles_days_before == 3
        assert config.closeout_enabled is DEFAULTS["closeout_enabled"]
        assert config.closeout_days_after == 1

    def test_the_settings_endpoint_serves_the_same_defaults(self):
        assert EVENT_SETTINGS_DEFAULTS[SETTINGS_KEY] == DEFAULTS


class TestWritingTheSettings:
    def test_a_single_field_may_be_sent(self):
        update = EventSettingsUpdate(outreach_reminders={"closeout_enabled": False})
        assert update.outreach_reminders is not None
        assert update.outreach_reminders.model_dump(exclude_unset=True) == {
            "closeout_enabled": False
        }

    @pytest.mark.parametrize("days", [DAYS_MIN - 1, DAYS_MAX + 1])
    def test_days_outside_the_bounds_are_refused(self, days):
        with pytest.raises(ValidationError):
            EventSettingsUpdate(outreach_reminders={"unfilled_roles_days_before": days})

    @pytest.mark.parametrize("field", ["unfilled_roles_enabled", "closeout_days_after"])
    def test_a_null_is_refused(self, field):
        with pytest.raises(ValidationError):
            EventSettingsUpdate(outreach_reminders={field: None})


class TestNoSettingIsStoredAsNull:
    """Every key is optional so a partial update can leave it out, but a
    stored null is served back to the screen as the setting's value, and for
    the dict-valued ones the GET's ``{**default, **stored}`` then raises on
    every read until somebody repairs the row."""

    @pytest.mark.parametrize(
        "key",
        sorted(
            name
            for name in EventSettingsUpdate.model_fields
            if name in EVENT_SETTINGS_DEFAULTS
        ),
    )
    def test_an_explicit_null_is_refused(self, key):
        with pytest.raises(ValidationError):
            EventSettingsUpdate(**{key: None})

    def test_leaving_every_key_out_is_still_a_valid_update(self):
        assert EventSettingsUpdate().model_dump(exclude_unset=True) == {}

    def test_a_null_inside_the_fallback_map_still_clears_one_type(self):
        update = EventSettingsUpdate(
            attendance_request_fallback_positions={"training": None}
        )
        assert update.attendance_request_fallback_positions == {"training": None}


class TestTheCompletedEmailSaysThankYou:
    def test_a_completed_request_thanks_them_for_having_the_department(self):
        assert request_status_closing("completed", "Falls FD") == (
            "Thank you for having Falls FD. We hope everyone enjoyed the "
            "visit, and we would be glad to come back."
        )

    @pytest.mark.parametrize(
        "status", ["submitted", "in_progress", "scheduled", "declined", "cancelled"]
    )
    def test_every_other_status_thanks_them_for_the_request(self, status):
        assert request_status_closing(status, "Falls FD") == (
            "Thank you for your request."
        )

    def test_both_default_bodies_end_on_the_closing_line(self):
        assert "{{closing}}" in DEFAULT_EVENT_REQUEST_STATUS_HTML
        assert "{{closing}}" in DEFAULT_EVENT_REQUEST_STATUS_TEXT
        assert "Thank you for your request." not in DEFAULT_EVENT_REQUEST_STATUS_HTML


class TestTheCloseOutCutoffFollowsTheCalendar:
    """Midnight on the department's calendar, ``days - 1`` days before today,
    whatever daylight saving did in between — not a count of 24-hour periods
    back from today's midnight in UTC."""

    def test_across_the_spring_change(self):
        tz = ZoneInfo("America/New_York")
        cutoff = closeout_cutoff(date(2026, 3, 9), tz, 2)
        assert cutoff == datetime(2026, 3, 8, tzinfo=tz).astimezone(timezone.utc)

    def test_across_the_autumn_change(self):
        tz = ZoneInfo("America/New_York")
        cutoff = closeout_cutoff(date(2026, 11, 2), tz, 2)
        assert cutoff == datetime(2026, 11, 1, tzinfo=tz).astimezone(timezone.utc)

    def test_one_day_is_the_start_of_today(self):
        tz = ZoneInfo("America/Chicago")
        cutoff = closeout_cutoff(date(2026, 6, 10), tz, 1)
        assert cutoff == datetime(2026, 6, 10, tzinfo=tz).astimezone(timezone.utc)
