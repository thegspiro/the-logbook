import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { TimelineEntry } from '../types';

const mockDecades = vi.fn();
const mockDecade = vi.fn();
const mockListEntries = vi.fn();

vi.mock('../services/api', () => ({
  historyTimelineService: {
    decades: (...args: unknown[]) => mockDecades(...args) as unknown,
    decade: (...args: unknown[]) => mockDecade(...args) as unknown,
  },
  historyListService: {
    list: (...args: unknown[]) => mockListEntries(...args) as unknown,
  },
}));

import HistoryTimelinePage from './HistoryTimelinePage';

const fire: TimelineEntry = {
  key: 'event:e1',
  kind: 'event',
  date: '1911-03-04',
  precision: 'day',
  circa: false,
  end_date: null,
  end_precision: null,
  end_circa: false,
  label: 'Mill fire',
  detail: 'Mill Street',
  record_type: 'event',
  record_id: 'e1',
  event_type_id: 't1',
  event_type_name: 'Fire or incident',
  publication_level: 'members',
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <HistoryTimelinePage />
    </MemoryRouter>
  );

describe('HistoryTimelinePage', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockDecades.mockReset();
    mockDecade.mockReset();
    mockListEntries.mockReset();
    mockListEntries.mockResolvedValue([]);
    mockDecades.mockResolvedValue([
      { decade: 1910, count: 1 },
      { decade: 1950, count: 4 },
    ]);
    mockDecade.mockResolvedValue([fire]);
  });

  it('opens the latest decade and loads another only when it is opened', async () => {
    renderPage();
    await waitFor(() => expect(mockDecade).toHaveBeenCalledTimes(1));
    expect(mockDecade).toHaveBeenCalledWith(1950, expect.anything());
    expect(await screen.findByRole('link', { name: 'Mill fire' })).toHaveAttribute('href', '/history/events/e1');

    await userEvent.click(screen.getByRole('button', { name: /1910s/ }));
    await waitFor(() => expect(mockDecade).toHaveBeenCalledWith(1910, expect.anything()));
  });

  it('shows events alone when milestones are switched off, and remembers it', async () => {
    renderPage();
    await waitFor(() => expect(mockDecades).toHaveBeenCalled());
    expect(mockDecades.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        kinds: ['event', 'apparatus_in', 'apparatus_out', 'line_of_duty', 'title', 'station_opened', 'station_closed'],
      })
    );

    await userEvent.click(screen.getByRole('checkbox', { name: 'Show milestones as well as events' }));
    await waitFor(() => expect(mockDecades).toHaveBeenLastCalledWith(expect.objectContaining({ kinds: ['event'] })));
    expect(JSON.parse(window.localStorage.getItem('history.timeline.filters') ?? '{}')).toEqual(
      expect.objectContaining({ milestones: false })
    );
  });

  it('says so when nothing is on the timeline yet', async () => {
    mockDecades.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('Nothing on the timeline yet')).toBeInTheDocument();
    expect(mockDecade).not.toHaveBeenCalled();
  });

  it('says a decade did not load, and loads it on a second try', async () => {
    mockDecade.mockReset();
    mockDecade.mockRejectedValueOnce(new Error('The server is down'));
    mockDecade.mockResolvedValue([fire]);
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('The server is down');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Mill fire' })).toBeInTheDocument();
  });

  it('does not show a decade answered for filters since changed', async () => {
    let answer: (list: TimelineEntry[]) => void = () => undefined;
    mockDecade.mockReset();
    mockDecade.mockReturnValueOnce(new Promise<TimelineEntry[]>((resolve) => (answer = resolve)));
    mockDecade.mockResolvedValue([{ ...fire, key: 'event:e2', label: 'School fire' }]);
    renderPage();
    await waitFor(() => expect(mockDecade).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Show milestones as well as events' }));
    await waitFor(() => expect(mockDecade).toHaveBeenCalledTimes(2));
    answer([fire]);
    expect(await screen.findByRole('link', { name: 'School fire' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Mill fire' })).not.toBeInTheDocument();
  });

  it('lists a retired event type, whose events are still there', async () => {
    mockListEntries.mockImplementation((_list: string, includeRetired?: boolean) =>
      Promise.resolve(includeRetired ? [{ id: 't9', name: 'Muster', is_retired: true }] : [])
    );
    renderPage();
    expect(await screen.findByRole('option', { name: 'Muster (retired)' })).toBeInTheDocument();
  });

  it('lets go of a remembered type that no longer exists', async () => {
    window.localStorage.setItem(
      'history.timeline.filters',
      JSON.stringify({ milestones: true, eventTypeId: 'merged-away', kinds: [] })
    );
    renderPage();
    await waitFor(() =>
      expect(mockDecades).toHaveBeenLastCalledWith(expect.not.objectContaining({ event_type_id: 'merged-away' }))
    );
  });

  it('says nothing matches, not that nothing is there, when narrowed', async () => {
    mockDecades.mockResolvedValue([]);
    renderPage();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Show milestones as well as events' }));
    expect(await screen.findByText('Nothing matches')).toBeInTheDocument();
  });
});
