"""How a message refers to a shift: by its event on an outreach sheet.

Owner decisions, 2026-12-07. A community outreach signup sheet is an event to
the people on it, so the bell entries and emails sent about one say "event"
and name it ("Station Tour for Lincoln Elementary on Dec 5") where a duty
shift's say "the Dec 5 shift". The screens have said so since 2026-12-05;
this is the same rule for what is sent.

Every sender builds its sentences from one ``ShiftWording``, so a notice and
the screen it links to cannot disagree about what the thing is called
(pitfall #29). A duty shift's wording is ``DUTY``, and every phrase it
produces is the text those messages carried before.
"""

from dataclasses import dataclass
from html import escape
from typing import Any, Dict, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import Organization


@dataclass(frozen=True)
class ShiftWording:
    """The words one shift's messages use."""

    #: "shift" or "event", for the middle of a sentence.
    noun: str
    #: "Shift" or "Event", for a title, a subject or a button.
    noun_title: str
    #: Who runs it, for the middle of a sentence.
    officer: str
    #: Where a member marks their arrival.
    arrival_place: str
    #: The event an outreach sheet staffs. None on a duty shift.
    title: Optional[str] = None
    #: Whether the sheet's event exists yet. The event sends its own reminder
    #: and cancellation notice, so those two are not also sent for the sheet.
    has_event: bool = False

    @property
    def is_outreach(self) -> bool:
        return self.title is not None

    @property
    def swap(self) -> str:
        """ "shift swap" on a duty shift; a volunteer trades a seat, not a shift."""
        return "swap" if self.title is not None else "shift swap"

    @property
    def swap_title(self) -> str:
        return "Swap" if self.title is not None else "Shift Swap"

    @property
    def held(self) -> str:
        """What a member holds and can give up: a shift, or a seat at an event."""
        return "seat" if self.title is not None else "shift"

    def yours(self, when: str) -> str:
        """ "your Dec 5 shift", or "your seat at <event> on Dec 5"."""
        if self.title is not None:
            return f"your seat at {self.title} on {when}"
        return f"your {when} shift"

    @property
    def offer(self) -> str:
        """ "shift offer" on a duty shift; "seat offer" at an event."""
        return f"{self.held} offer"

    def dated(self, when: str) -> str:
        """ "the Dec 5 shift", or "Station Tour for Lincoln Elementary on Dec 5"."""
        if self.title is not None:
            return f"{self.title} on {when}"
        return f"the {when} shift"

    def yours_on(self, when: str) -> str:
        """ "Your shift on Dec 5", or the event and its date."""
        if self.title is not None:
            return f"{self.title} on {when}"
        return f"Your shift on {when}"

    def template_context(self) -> Dict[str, Any]:
        """The variables the shift email templates take their wording from.

        ``event_html`` and ``event_text`` are whole lines, empty on a duty
        shift, so a template never prints a label with nothing after it.
        """
        event_html = ""
        event_text = ""
        if self.title is not None:
            event_html = f"<p><strong>Event:</strong> {escape(self.title)}</p>"
            event_text = f"Event: {self.title}"
        return {
            "shift_noun": self.noun,
            "shift_noun_title": self.noun_title,
            "shift_officer_label": self.officer,
            "arrival_place": self.arrival_place,
            "event_html": event_html,
            "event_text": event_text,
        }


DUTY = ShiftWording(
    noun="shift",
    noun_title="Shift",
    officer="shift officer",
    arrival_place="the station",
)


async def shift_wording(db: AsyncSession, shift: Any) -> ShiftWording:
    """The wording for this shift's messages.

    One cheap attribute read for a duty shift, which is nearly every shift.
    ``is True`` and not truthiness: senders hand this partial stand-ins as
    well as rows, and an attribute a stand-in never set must read as a shift.
    """
    if getattr(shift, "is_outreach", False) is not True:
        return DUTY

    from app.services.event_request_service import outreach_sheet_titles
    from app.services.event_staffing_service import sheet_event

    organization_id = str(shift.organization_id)
    org = await db.scalar(
        select(Organization).where(Organization.id == organization_id)
    )
    titles = await outreach_sheet_titles(db, org, organization_id, [str(shift.id)])
    event = await sheet_event(db, str(shift.id), organization_id)
    return ShiftWording(
        noun="event",
        noun_title="Event",
        officer="event lead",
        arrival_place="the event",
        title=titles.get(str(shift.id)) or "Community outreach event",
        has_event=event is not None,
    )
