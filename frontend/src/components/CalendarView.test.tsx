import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { CalendarView } from './CalendarView';
import type { EventBusyBlock } from '../types/event';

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

  it('shows no blocks when given no loader', () => {
    renderWithRouter(<CalendarView events={[]} timezone={TZ} />);

    expect(screen.queryByText('Private meeting')).not.toBeInTheDocument();
    expect(loadBusyBlocks).not.toHaveBeenCalled();
  });
});
