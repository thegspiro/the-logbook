"""The calendar invite attached to the screening-scheduled email (2026-12-05).

One ``VEVENT`` in an RFC 5545 ``.ics`` file, written by hand as
``integration_services/ical_service.py`` writes its feeds, so no dependency is
added for one event.

What it says, and what it leaves out:

* **The title is generic** — "Medical appointment", never the screening's
  name. A calendar is often shared with a spouse, a dispatcher's view or an
  assistant, and an event titled "Psychological evaluation" discloses what the
  email body tells only the member. The office is the location, and the
  description links to the physicals information page.
* **A time makes a one-hour event**; without one it is an all-day event on the
  appointment date. The time is the department's wall-clock time, converted
  to UTC here so every calendar shows it at the right hour wherever the
  member's device thinks it is.
* **One UID per record.** A rescheduled appointment sends the same UID with a
  higher SEQUENCE, which is what tells a calendar to move the event it already
  has rather than add a second one. Most clients honour it for a published
  (``METHOD:PUBLISH``) invite; a few add a copy.
"""

from datetime import date, datetime, time, timedelta, timezone
from typing import List, Optional
from zoneinfo import ZoneInfo

#: What every calendar shows as the event's name; see the module docstring.
EVENT_TITLE = "Medical appointment"
#: How long a timed event is drawn. The clinic's own slot is not known.
EVENT_LENGTH = timedelta(hours=1)
FILENAME = "appointment.ics"

# RFC 5545 §3.1: content lines are folded at 75 octets.
_LINE_OCTETS = 75


def _escape(text: str) -> str:
    """A TEXT value, escaped per RFC 5545 §3.3.11.

    Every line break becomes the two characters ``\\n`` — a bare CR or LF
    left in a value would end the content line there and let the rest of the
    office name or address be read as a property of its own.
    """
    return (
        text.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\r", "\\n")
        .replace("\n", "\\n")
    )


def _fold(line: str) -> List[str]:
    """``line`` split into content lines of at most 75 octets."""
    encoded = line.encode("utf-8")
    if len(encoded) <= _LINE_OCTETS:
        return [line]
    parts: List[str] = []
    current = ""
    limit = _LINE_OCTETS
    for char in line:
        if len((current + char).encode("utf-8")) > limit:
            parts.append(current)
            current = char
            # A continuation line starts with one space, which counts.
            limit = _LINE_OCTETS - 1
        else:
            current += char
    parts.append(current)
    return [parts[0], *(" " + part for part in parts[1:])]


def _utc(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def build_invite(
    *,
    record_id: str,
    on: date,
    at: Optional[time],
    zone: ZoneInfo,
    location: str,
    info_url: str,
    sequence: int,
    now: Optional[datetime] = None,
) -> str:
    """The ``.ics`` body for one screening appointment.

    ``sequence`` must grow each time the same record is re-sent; the caller
    passes the time of sending in seconds, which always does.
    """
    stamp = now or datetime.now(timezone.utc)
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//The Logbook//Medical Screening//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        f"UID:screening-{record_id}@thelogbook.app",
        f"SEQUENCE:{sequence}",
        f"DTSTAMP:{_utc(stamp)}",
    ]
    if at is not None:
        start = datetime.combine(on, at, tzinfo=zone)
        lines.append(f"DTSTART:{_utc(start)}")
        lines.append(f"DTEND:{_utc(start + EVENT_LENGTH)}")
    else:
        lines.append(f"DTSTART;VALUE=DATE:{on.strftime('%Y%m%d')}")
        lines.append(f"DTEND;VALUE=DATE:{(on + timedelta(days=1)).strftime('%Y%m%d')}")
    lines.append(f"SUMMARY:{_escape(EVENT_TITLE)}")
    if location:
        lines.append(f"LOCATION:{_escape(location)}")
    lines.append(
        f"DESCRIPTION:{_escape('Where to go, what to bring and the forms: ' + info_url)}"
    )
    # A URI value is not TEXT: commas and semicolons stay, line breaks go.
    lines.append(f"URL:{''.join(info_url.splitlines())}")
    lines.extend(["END:VEVENT", "END:VCALENDAR"])
    folded: List[str] = []
    for line in lines:
        folded.extend(_fold(line))
    return "\r\n".join(folded) + "\r\n"
