"""The calendar invite on the screening-scheduled email (2026-12-05)."""

from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo

import pytest

from app.services.screening_calendar_invite import EVENT_TITLE, build_invite

pytestmark = pytest.mark.unit

STAMP = datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc)
NEW_YORK = ZoneInfo("America/New_York")


def _invite(**overrides) -> str:
    fields = dict(
        record_id="rec-1",
        on=date(2027, 1, 12),
        at=time(9, 30),
        zone=NEW_YORK,
        location="Northside Health, 250 Hospital Drive",
        info_url="https://example.org/medical-screening/info",
        sequence=100,
        now=STAMP,
    )
    fields.update(overrides)
    return build_invite(**fields)


def _lines(ics: str) -> list[str]:
    """Content lines with folding undone (RFC 5545 §3.1)."""
    return ics.replace("\r\n ", "").split("\r\n")


class TestTheEvent:
    def test_a_timed_appointment_is_an_hour_in_utc(self):
        lines = _lines(_invite())
        # 9:30 in New York in January is 14:30 UTC (EST, UTC-5).
        assert "DTSTART:20270112T143000Z" in lines
        assert "DTEND:20270112T153000Z" in lines

    def test_the_department_zone_follows_daylight_saving(self):
        lines = _lines(_invite(on=date(2027, 7, 12)))
        # In July New York is on EDT, UTC-4.
        assert "DTSTART:20270712T133000Z" in lines

    def test_without_a_time_it_is_an_all_day_event(self):
        lines = _lines(_invite(at=None))
        assert "DTSTART;VALUE=DATE:20270112" in lines
        assert "DTEND;VALUE=DATE:20270113" in lines

    def test_the_title_is_generic_and_the_uid_is_the_records(self):
        lines = _lines(_invite())
        assert f"SUMMARY:{EVENT_TITLE}" in lines
        assert "UID:screening-rec-1@thelogbook.app" in lines
        assert "SEQUENCE:100" in lines

    def test_location_and_link_are_carried(self):
        lines = _lines(_invite())
        assert "LOCATION:Northside Health\\, 250 Hospital Drive" in lines
        assert "URL:https://example.org/medical-screening/info" in lines


class TestTheFile:
    def test_a_line_break_in_the_office_cannot_start_a_property(self):
        """An office typed with a newline must not inject its own event lines."""
        ics = _invite(location="Clinic\r\nATTENDEE:mailto:evil@example.com\nX")
        lines = _lines(ics)
        assert not any(line.startswith("ATTENDEE") for line in lines)
        location = next(line for line in lines if line.startswith("LOCATION:"))
        assert location == "LOCATION:Clinic\\nATTENDEE:mailto:evil@example.com\\nX"

    def test_lines_are_crlf_and_folded_to_75_octets(self):
        ics = _invite(location="Ö" * 120)
        assert ics.endswith("\r\n")
        assert "\n" not in ics.replace("\r\n", "")
        for line in ics.split("\r\n"):
            assert len(line.encode("utf-8")) <= 75
        location = next(line for line in _lines(ics) if line.startswith("LOCATION:"))
        assert location == "LOCATION:" + "Ö" * 120

    def test_it_is_one_calendar_with_one_event(self):
        lines = _lines(_invite())
        assert lines[0] == "BEGIN:VCALENDAR"
        assert lines.count("BEGIN:VEVENT") == 1
        assert "METHOD:PUBLISH" in lines
