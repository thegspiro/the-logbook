"""Paths into an event's page, for the emails and notices that link to it."""

# The id of the event page's "Staffing & outreach" tab (EventDetailPage.tsx).
# The page opens on Overview, and the crew seats, volunteer sheet and guest
# cards are on this tab, so a link that sends someone to take or answer a seat
# has to name it. An unknown tab id falls back to the first tab, so a link is
# never broken by an event that has no such section.
STAFFING_TAB = "staffing"


def event_staffing_path(event_id: object) -> str:
    """The event page, opened on the tab that holds its seats."""
    return f"/events/{event_id}?tab={STAFFING_TAB}"
