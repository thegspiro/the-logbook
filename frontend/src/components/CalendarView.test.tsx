import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { EventListItem } from '../types/event';
import { CalendarView } from './CalendarView';

const event = (overrides: Partial<EventListItem>): EventListItem =>
  ({
    id: 'e1',
    title: 'Company Drill',
    event_type: 'training',
    start_datetime: '2026-08-12T18:00:00Z',
    end_datetime: '2026-08-12T20:00:00Z',
    ...overrides,
  }) as EventListItem;

const EVENTS = [
  event({}),
  event({ id: 'e2', title: 'Board Session', event_type: 'business_meeting', is_restricted: true }),
  event({ id: 'e3', title: 'Open House', start_datetime: '2026-08-14T18:00:00Z' }),
];

describe('CalendarView', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 20, 9));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says how many of a day’s events are restricted', () => {
    renderWithRouter(<CalendarView events={EVENTS} timezone="America/New_York" />);

    expect(screen.getByRole('button', { name: 'August 12, 2026, 2 events, 1 restricted' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'August 14, 2026, 1 event' })).toBeInTheDocument();
  });

  it('draws a lock on the restricted event alone', () => {
    renderWithRouter(<CalendarView events={EVENTS} timezone="America/New_York" />);

    const day = screen.getByRole('button', { name: /August 12/ });
    expect(within(day).getAllByTestId(/^restricted-/)).toHaveLength(1);
    expect(within(day).getByTestId('restricted-e2')).toBeInTheDocument();
  });

  it('labels the restricted event in the selected day’s list', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CalendarView events={EVENTS} timezone="America/New_York" />);

    await user.click(screen.getByRole('button', { name: /August 12/ }));

    expect(within(screen.getByRole('link', { name: /Board Session/ })).getByText('Restricted')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /Company Drill/ })).queryByText('Restricted')).toBeNull();
  });
});
