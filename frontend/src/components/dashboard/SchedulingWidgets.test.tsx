import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router';

const getWidgetPreferences = vi.fn();
const getWidgetSummary = vi.fn();
const saveWidgetPreferences = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getWidgetPreferences: (...args: unknown[]) => getWidgetPreferences(...args) as unknown,
    getWidgetSummary: (...args: unknown[]) => getWidgetSummary(...args) as unknown,
    saveWidgetPreferences: (...args: unknown[]) => saveWidgetPreferences(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => {
      toastSuccess(...args);
    },
    error: (...args: unknown[]) => {
      toastError(...args);
    },
  },
}));

import SchedulingWidgets from './SchedulingWidgets';

const summary = {
  timezone: 'America/New_York',
  window_start: '2026-08-22T04:00:00Z',
  window_end: '2026-09-05T04:00:00Z',
  today_staffing: 11,
  future_coverage_gaps: 2,
  open_slots: 3,
  pending_staffing_changes: 4,
  incomplete_closeouts: 5,
  workload_imbalance: 6,
  scheduling_enabled: true,
};

const renderWidget = () =>
  render(
    <BrowserRouter>
      <SchedulingWidgets timezone="America/New_York" />
    </BrowserRouter>
  );

describe('SchedulingWidgets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getWidgetPreferences.mockResolvedValue({ widgets: {} });
    getWidgetSummary.mockResolvedValue(summary);
    saveWidgetPreferences.mockResolvedValue({ widgets: {} });
  });

  it('renders every operational count without exposing the raw timezone identifier', async () => {
    renderWidget();
    expect(await screen.findByLabelText('Future Coverage Gaps: 2. View filtered schedule.')).toBeInTheDocument();
    // The organization timezone still drives which day "today" is; it is not
    // copy for the member to read.
    expect(screen.queryByText('America/New_York', { exact: false })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Open Slots: 3. View filtered schedule.')).toBeInTheDocument();
    expect(screen.getByLabelText('Pending Changes: 4. View filtered schedule.')).toBeInTheDocument();
    expect(screen.getByLabelText('Incomplete Closeouts: 5. Open Shift Close-Out.')).toBeInTheDocument();
    // Its window is not the others': it counts every shift left open.
    expect(screen.getByLabelText('Incomplete Closeouts: 5. Open Shift Close-Out.')).toHaveTextContent(
      'All ended shifts'
    );
    expect(screen.getAllByRole('button', { name: /View filtered schedule/ })).toHaveLength(3);
    expect(getWidgetSummary).toHaveBeenCalledTimes(1);
  });

  // How many people are on today, and the gap between the busiest member and the
  // least busy one, ask nothing of anybody; the coverage gaps do.
  it('shows no plain staffing total', async () => {
    renderWidget();
    await screen.findByLabelText('Open Slots: 3. View filtered schedule.');
    expect(screen.queryByText('Today’s Staffing')).not.toBeInTheDocument();
    expect(screen.queryByText('Workload Balance')).not.toBeInTheDocument();
  });

  it('opens each tile on its own saved window', async () => {
    getWidgetPreferences.mockResolvedValue({ widgets: { open_slots: { horizon_days: 30, platoon: 'A' } } });
    const user = userEvent.setup();
    renderWidget();

    await user.click(await screen.findByLabelText('Open Slots: 3. View filtered schedule.'));
    expect(new URLSearchParams(window.location.search).get('horizon_days')).toBe('30');
    expect(new URLSearchParams(window.location.search).get('platoon')).toBe('A');

    await user.click(screen.getByLabelText('Pending Changes: 4. View filtered schedule.'));
    expect(new URLSearchParams(window.location.search).get('horizon_days')).toBe('14');
  });

  // Ended shifts are on Shift Close-Out; the schedule's tabs start from today.
  it('opens Shift Close-Out from the closeouts tile and names its platoon', async () => {
    getWidgetPreferences.mockResolvedValue({ widgets: { incomplete_closeouts: { horizon_days: 14, platoon: 'A' } } });
    const user = userEvent.setup();
    renderWidget();

    const tile = await screen.findByLabelText('Incomplete Closeouts: 5. Open Shift Close-Out.');
    expect(tile).toHaveTextContent('Platoon A, all ended shifts');
    await user.click(tile);
    expect(window.location.pathname).toBe('/scheduling/admin/closeout');
    expect(window.location.search).toBe('');
  });

  it('requests one summary for each distinct saved filter set', async () => {
    getWidgetPreferences.mockResolvedValue({
      widgets: {
        future_coverage_gaps: { horizon_days: 30, platoon: 'B' },
        open_slots: { horizon_days: 14, platoon: 'A' },
      },
    });

    renderWidget();

    await screen.findByLabelText('Future Coverage Gaps: 2. View filtered schedule.');
    expect(getWidgetSummary).toHaveBeenCalledTimes(3);
    expect(getWidgetSummary).toHaveBeenCalledWith(expect.objectContaining({ platoon: 'B' }));
    expect(getWidgetSummary).toHaveBeenCalledWith(expect.objectContaining({ platoon: 'A' }));
    expect(getWidgetSummary.mock.calls.some(([filters]) => !('platoon' in filters))).toBe(true);
  });

  it('shows the disabled state instead of actionable totals', async () => {
    getWidgetSummary.mockResolvedValue({ ...summary, scheduling_enabled: false });
    renderWidget();
    expect(await screen.findByText('Scheduling is disabled for this organization.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Future Coverage Gaps: 2. View filtered schedule.')).not.toBeInTheDocument();
  });

  it('saves defaults for the selected widget and reloads validated preferences', async () => {
    getWidgetPreferences.mockResolvedValue({
      widgets: {},
      available_platoons: ['A', 'B'],
    });
    const user = userEvent.setup();
    renderWidget();
    await screen.findByLabelText('Future Coverage Gaps: 2. View filtered schedule.');
    await user.selectOptions(screen.getByLabelText('Platoon'), 'A');
    await user.selectOptions(screen.getByLabelText('Days'), '30');
    await user.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() =>
      expect(saveWidgetPreferences).toHaveBeenCalledWith({
        widgets: { future_coverage_gaps: { platoon: 'A', horizon_days: 30 } },
      })
    );
    expect(toastSuccess).toHaveBeenCalledWith('Widget defaults saved');
  });

  it('offers only the platoons the department has, with an all option', async () => {
    getWidgetPreferences.mockResolvedValue({
      widgets: {},
      available_platoons: ['A', 'B'],
    });
    renderWidget();
    await screen.findByLabelText('Future Coverage Gaps: 2. View filtered schedule.');

    const platoon = screen.getByLabelText('Platoon');
    expect(platoon.tagName).toBe('SELECT');
    expect([...(platoon as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['All platoons', 'A', 'B']);
  });

  it('reports permission loss or removed-filter failures without retaining a false success state', async () => {
    getWidgetPreferences.mockRejectedValue(new Error('Forbidden'));
    renderWidget();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(screen.getByRole('alert')).toHaveTextContent('Forbidden');
    expect(screen.queryByLabelText(/View filtered schedule/)).not.toBeInTheDocument();
  });
});
