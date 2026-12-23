import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { PAST_EVENTS_PAGE_SIZE } from '../constants/config';

const getEvents = vi.fn();
vi.mock('../services/api', () => ({
  eventService: { getEvents: (...args: unknown[]) => getEvents(...args) as unknown },
}));

import PastEventsTab from './PastEventsTab';

const event = (id: string, title: string) => ({
  id,
  title,
  event_type: 'business_meeting',
  start_datetime: '2026-11-03T01:00:00Z',
  end_datetime: '2026-11-03T03:00:00Z',
  requires_rsvp: false,
  is_cancelled: false,
});

describe('PastEventsTab', () => {
  beforeEach(() => {
    getEvents.mockReset();
    getEvents.mockResolvedValue([
      {
        id: 'evt-1',
        title: 'Special Business Meeting',
        event_type: 'business_meeting',
        start_datetime: '2026-11-03T01:00:00Z',
        end_datetime: '2026-11-03T03:00:00Z',
        requires_rsvp: true,
        is_cancelled: false,
        going_count: 9,
        not_going_count: 2,
      },
    ]);
  });

  it('calls the RSVP count what it is, not attendance', async () => {
    // going_count counts members who replied Going before the event, not who
    // checked in; calling it attendance put RSVPs in its place on a list of
    // events that have already happened.
    renderWithRouter(<PastEventsTab />);
    expect(await screen.findByText('9 replied going')).toBeInTheDocument();
    expect(screen.queryByText(/attended/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load older events' })).not.toBeInTheDocument();
  });

  it('pages back through older events from the same cutoff', async () => {
    const page = Array.from({ length: PAST_EVENTS_PAGE_SIZE }, (_, i) => event(`p1-${i}`, `Recent ${i}`));
    getEvents.mockReset();
    getEvents.mockResolvedValueOnce(page).mockResolvedValueOnce([event('old', 'The oldest drill')]);
    const user = userEvent.setup();
    renderWithRouter(<PastEventsTab />);

    await user.click(await screen.findByRole('button', { name: 'Load older events' }));

    expect(await screen.findByText('The oldest drill')).toBeInTheDocument();
    expect(screen.getByText('Recent 0')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load older events' })).not.toBeInTheDocument();
    const [first, second] = getEvents.mock.calls.map((call) => call[0] as Record<string, unknown>);
    expect(first).toMatchObject({ newest_first: true, skip: 0, limit: PAST_EVENTS_PAGE_SIZE });
    expect(second).toEqual({ ...first, skip: PAST_EVENTS_PAGE_SIZE });
  });
});
