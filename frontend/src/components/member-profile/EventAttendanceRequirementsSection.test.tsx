import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, screen, waitFor } from '@testing-library/react';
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
import { useEventCountProgress } from '../../hooks/useEventCountProgress';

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
  it('shows the count against the target and lists the events that counted', async () => {
    renderWithRouter(
      <EventAttendanceRequirementsSection progress={[outreach]} failed={false} onRetry={vi.fn()} isSelf />
    );

    expect(screen.getByText('1 of 2 events')).toBeInTheDocument();
    expect(screen.getByText('In progress')).toBeInTheDocument();
    expect(screen.getByText('Reduced from 3 because you joined during the period.')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Community outreach progress' })).toHaveAttribute(
      'aria-valuenow',
      '1'
    );

    await userEvent.click(screen.getByText('Events that counted (1)'));
    expect(screen.getByRole('link', { name: 'Elementary school visit' })).toHaveAttribute('href', '/events/evt-1');
  });

  it('says so when nothing has counted yet', () => {
    renderWithRouter(
      <EventAttendanceRequirementsSection
        progress={[{ ...outreach, attended_count: 0, events: [], prorated: false, target: 3 }]}
        failed={false}
        onRetry={vi.fn()}
        isSelf={false}
      />
    );

    expect(screen.getByText('No events have counted yet this period.')).toBeInTheDocument();
    expect(screen.queryByText(/Reduced from/)).not.toBeInTheDocument();
  });

  it('renders nothing for a member with no requirements', () => {
    const { container } = renderWithRouter(
      <EventAttendanceRequirementsSection progress={[]} failed={false} onRetry={vi.fn()} isSelf />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('says a failed read failed and offers to try again', async () => {
    const onRetry = vi.fn();
    renderWithRouter(<EventAttendanceRequirementsSection progress={[]} failed onRetry={onRetry} isSelf />);

    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('useEventCountProgress', () => {
  beforeEach(() => {
    mockProgress.mockReset();
  });

  it("reads the member's progress", async () => {
    mockProgress.mockResolvedValue([outreach]);
    const { result } = renderHook(() => useEventCountProgress('u-1', true));

    await waitFor(() => expect(result.current.progress).toEqual([outreach]));
    expect(mockProgress).toHaveBeenCalledWith('u-1');
    expect(result.current.failed).toBe(false);
  });

  it('asks nothing when the viewer may not see it', () => {
    const { result } = renderHook(() => useEventCountProgress('u-1', false));

    expect(mockProgress).not.toHaveBeenCalled();
    expect(result.current.progress).toEqual([]);
  });

  it('reports a failed read, and a retry that succeeds clears it', async () => {
    mockProgress.mockRejectedValueOnce(new Error('down'));
    mockProgress.mockResolvedValueOnce([outreach]);
    const { result } = renderHook(() => useEventCountProgress('u-1', true));

    await waitFor(() => expect(result.current.failed).toBe(true));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.progress).toEqual([outreach]));
    expect(result.current.failed).toBe(false);
  });
});
