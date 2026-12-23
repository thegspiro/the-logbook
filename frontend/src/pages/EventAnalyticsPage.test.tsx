import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { EventAnalyticsPage } from './EventAnalyticsPage';
import { eventService } from '../services/api';

vi.mock('../services/api', () => ({
  eventService: { getAnalyticsSummary: vi.fn() },
}));

it('sends calendar dates without converting the reporting period to UTC', async () => {
  vi.mocked(eventService.getAnalyticsSummary).mockResolvedValue({});
  render(
    <MemoryRouter>
      <EventAnalyticsPage />
    </MemoryRouter>
  );

  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-03-08' } });
  fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-03-08' } });

  await waitFor(() =>
    expect(eventService.getAnalyticsSummary).toHaveBeenLastCalledWith({
      start_date: '2026-03-08',
      end_date: '2026-03-08',
    })
  );
});

// A month's column is 36px wide, and "Jan 2026" in one line overran it: the
// label was cut to "Jan 2…" on every column once a year of months was shown.
it('labels each month of the trend on two lines, so neither part is cut off', async () => {
  vi.mocked(eventService.getAnalyticsSummary).mockResolvedValue({
    monthly_event_counts: [
      { month: '2026-01', count: 2 },
      { month: '2026-02', count: 1 },
    ],
  });
  render(
    <MemoryRouter>
      <EventAnalyticsPage />
    </MemoryRouter>
  );

  const chart = await screen.findByRole('region', { name: 'Monthly event trend chart' });
  expect(within(chart).getByText('Jan')).toBeInTheDocument();
  expect(within(chart).getByText('Feb')).toBeInTheDocument();
  expect(within(chart).getAllByText('2026')).toHaveLength(2);
});

it('keeps the newest period on the screen when an older answer arrives last', async () => {
  let answerFirst: (summary: Record<string, unknown>) => void = () => undefined;
  const first = new Promise<Record<string, unknown>>((resolve) => {
    answerFirst = resolve;
  });
  vi.mocked(eventService.getAnalyticsSummary).mockReset();
  vi.mocked(eventService.getAnalyticsSummary)
    .mockReturnValueOnce(first)
    .mockResolvedValue({ monthly_event_counts: [{ month: '2026-02', count: 1 }] });
  render(
    <MemoryRouter>
      <EventAnalyticsPage />
    </MemoryRouter>
  );
  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-02-01' } });
  await screen.findByText('Feb');

  await act(async () => {
    answerFirst({ monthly_event_counts: [{ month: '2025-11', count: 4 }] });
    await first;
  });

  expect(screen.getByText('Feb')).toBeInTheDocument();
  expect(screen.queryByText('Nov')).not.toBeInTheDocument();
  expect(screen.getByTitle(/: 1 event$/)).toBeInTheDocument();
});
