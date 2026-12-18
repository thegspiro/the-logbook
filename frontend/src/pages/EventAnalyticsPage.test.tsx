import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
