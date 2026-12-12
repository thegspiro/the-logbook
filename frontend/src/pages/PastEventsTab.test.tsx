import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../test/utils';

const getEvents = vi.fn();
vi.mock('../services/api', () => ({
  eventService: { getEvents: (...args: unknown[]) => getEvents(...args) as unknown },
}));

import PastEventsTab from './PastEventsTab';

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
  });
});
