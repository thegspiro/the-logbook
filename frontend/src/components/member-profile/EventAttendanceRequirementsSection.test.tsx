import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { EventCountProgress } from '../../types/training';

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

const mockProgress = vi.fn();
vi.mock('../../services/trainingServices', () => ({
  complianceConfigService: {
    getMemberEventProgress: (...args: unknown[]) => mockProgress(...args) as unknown,
  },
}));

import EventAttendanceRequirementsSection from './EventAttendanceRequirementsSection';

const outreach: EventCountProgress = {
  requirement_id: 'req-outreach',
  name: 'Community outreach',
  event_types: ['public_education'],
  custom_categories: [],
  period: 'year',
  period_start: '2026-01-01',
  period_end: '2026-12-31',
  required_count: 3,
  target: 2,
  prorated: true,
  attended_count: 1,
  status: 'in_progress',
  profile_name: 'Everyone',
  events: [
    {
      event_id: 'evt-1',
      title: 'Elementary school visit',
      start_datetime: '2026-03-04T15:00:00Z',
      event_type: 'public_education',
      custom_category: null,
    },
  ],
};

describe('EventAttendanceRequirementsSection', () => {
  beforeEach(() => {
    mockProgress.mockReset();
  });

  it('shows the count against the target and lists the events that counted', async () => {
    mockProgress.mockResolvedValue([outreach]);
    renderWithRouter(<EventAttendanceRequirementsSection userId="u-1" isSelf />);

    expect(await screen.findByText('1 of 2 events')).toBeInTheDocument();
    expect(mockProgress).toHaveBeenCalledWith('u-1');
    expect(screen.getByText('In progress')).toBeInTheDocument();
    expect(screen.getByText('Reduced from 3 because you joined during the period.')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Community outreach progress' })).toHaveAttribute(
      'aria-valuenow',
      '1'
    );

    await userEvent.click(screen.getByText('Events that counted (1)'));
    expect(screen.getByRole('link', { name: 'Elementary school visit' })).toHaveAttribute('href', '/events/evt-1');
  });

  it('says so when nothing has counted yet', async () => {
    mockProgress.mockResolvedValue([{ ...outreach, attended_count: 0, events: [], prorated: false, target: 3 }]);
    renderWithRouter(<EventAttendanceRequirementsSection userId="u-1" isSelf={false} />);

    expect(await screen.findByText('No events have counted yet this period.')).toBeInTheDocument();
    expect(screen.queryByText(/Reduced from/)).not.toBeInTheDocument();
  });

  it('renders nothing for a member with no requirements', async () => {
    mockProgress.mockResolvedValue([]);
    const { container } = renderWithRouter(<EventAttendanceRequirementsSection userId="u-1" isSelf />);

    await waitFor(() => expect(mockProgress).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
