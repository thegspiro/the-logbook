import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { EventBusyBlock, EventListItem } from '../types/event';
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

const TZ = 'America/New_York';

const block: EventBusyBlock = {
  start_datetime: '2026-12-15T23:00:00Z',
  end_datetime: '2026-12-16T01:00:00Z',
  location_name: 'Board room',
};

const loadBusyBlocks = vi.fn<(start: string, end: string) => Promise<EventBusyBlock[]>>();

describe('CalendarView busy blocks', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T15:00:00Z'));
    loadBusyBlocks.mockReset();
    loadBusyBlocks.mockResolvedValue([block]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a private meeting on its day with the time and room, and no link', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CalendarView events={[]} timezone={TZ} loadBusyBlocks={loadBusyBlocks} />);

    const day = await screen.findByRole('button', { name: /December 15, 2026, 1 private meeting/ });
    expect(within(day).getByText('Private meeting')).toBeInTheDocument();

    await user.click(day);

    expect(screen.getByText(/6:00 PM to 8:00 PM/)).toHaveTextContent('6:00 PM to 8:00 PM · Board room');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('asks for the shown grid, and a new month drops the last one’s blocks', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CalendarView events={[]} timezone={TZ} loadBusyBlocks={loadBusyBlocks} />);
    await screen.findByRole('button', { name: /December 15, 2026, 1 private meeting/ });

    const [start, end] = loadBusyBlocks.mock.calls[0] ?? [];
    // December 2026's grid runs Sunday Nov 29 to Saturday Jan 2.
    expect(new Date(start ?? '').getTime()).toBeLessThanOrEqual(new Date('2026-11-29T00:00:00Z').getTime());
    expect(new Date(end ?? '').getTime()).toBeGreaterThanOrEqual(new Date('2027-01-03T00:00:00Z').getTime());

    let release: (blocks: EventBusyBlock[]) => void = () => undefined;
    loadBusyBlocks.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    await user.click(screen.getByRole('button', { name: 'Next month' }));

    expect(loadBusyBlocks).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Private meeting')).not.toBeInTheDocument();
    release([]);
  });

  it('says so when the rooms could not be loaded', async () => {
    loadBusyBlocks.mockReset();
    loadBusyBlocks.mockRejectedValue(new Error('offline'));
    renderWithRouter(<CalendarView events={[]} timezone={TZ} loadBusyBlocks={loadBusyBlocks} />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Rooms held by private meetings could not be loaded, so a booked room may look free.'
    );
  });

  it('shows a private meeting on every day it runs', async () => {
    loadBusyBlocks.mockReset();
    loadBusyBlocks.mockResolvedValue([{ ...block, end_datetime: '2026-12-17T18:00:00Z' }]);
    const user = userEvent.setup();
    renderWithRouter(<CalendarView events={[]} timezone={TZ} loadBusyBlocks={loadBusyBlocks} />);

    await screen.findByRole('button', { name: /December 15, 2026, 1 private meeting/ });
    await user.click(screen.getByRole('button', { name: /December 17, 2026, 1 private meeting/ }));
    expect(screen.queryByRole('button', { name: /December 18, 2026, 1 private meeting/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Dec 15.*6:00 PM.*Dec 17.*1:00 PM/)).toBeInTheDocument();
  });

  it('shows no blocks when given no loader', () => {
    renderWithRouter(<CalendarView events={[]} timezone={TZ} />);

    expect(screen.queryByText('Private meeting')).not.toBeInTheDocument();
    expect(loadBusyBlocks).not.toHaveBeenCalled();
  });
});

const renderCalendar = (timezone: string) => renderWithRouter(<CalendarView events={[]} timezone={timezone} />);

describe('CalendarView months', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Still 31 October in Los Angeles, already 1 November in Auckland.
    vi.setSystemTime(new Date('2026-11-01T03:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens on the department's month, not the browser's", () => {
    const { unmount } = renderCalendar('America/Los_Angeles');
    expect(screen.getByRole('heading', { name: 'October 2026' })).toBeInTheDocument();
    unmount();

    renderCalendar('Pacific/Auckland');
    expect(screen.getByRole('heading', { name: 'November 2026' })).toBeInTheDocument();
  });

  it('steps over a year end one year at a time', () => {
    renderCalendar('UTC');
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
  });
});

const camp = (patch: Partial<EventListItem>) =>
  ({
    id: 'e1',
    title: 'Wildland camp',
    event_type: 'training',
    start_datetime: '2026-03-10T18:00:00Z',
    end_datetime: '2026-03-12T16:00:00Z',
    is_cancelled: false,
    ...patch,
  }) as EventListItem;

const day = (n: number) => screen.getByRole('button', { name: new RegExp(`^March ${n}, 2026`) });

describe('CalendarView events', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-04T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows an event on every day it runs, with both ends in the day list', () => {
    renderWithRouter(<CalendarView events={[camp({})]} timezone="UTC" />);

    expect(day(9)).not.toHaveTextContent('Wildland camp');
    for (const n of [10, 11, 12]) expect(day(n)).toHaveTextContent('Wildland camp');
    expect(day(13)).not.toHaveTextContent('Wildland camp');

    fireEvent.click(day(11));
    expect(screen.getByText(/Mar 10.*6:00 PM.*Mar 12.*4:00 PM/)).toBeInTheDocument();
  });

  it('leaves an event that ends at midnight off the next day', () => {
    renderWithRouter(<CalendarView events={[camp({ end_datetime: '2026-03-11T00:00:00Z' })]} timezone="UTC" />);

    expect(day(10)).toHaveTextContent('Wildland camp');
    expect(day(11)).not.toHaveTextContent('Wildland camp');
  });

  it('marks a cancelled event in the grid, not only once its day is opened', () => {
    renderWithRouter(<CalendarView events={[camp({ is_cancelled: true })]} timezone="UTC" />);

    expect(day(10)).toHaveTextContent('Cancelled: Wildland camp');
  });
});
