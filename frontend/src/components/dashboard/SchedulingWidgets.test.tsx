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
  special_operations: 7,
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

  it('renders all operational totals without exposing the raw timezone identifier', async () => {
    renderWidget();
    expect(await screen.findByLabelText('Today’s Staffing: 11. View filtered schedule.')).toBeInTheDocument();
    // The organization timezone still drives which day "today" is; it is not
    // copy for the member to read.
    expect(screen.queryByText('America/New_York', { exact: false })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Future Coverage Gaps: 2. View filtered schedule.')).toBeInTheDocument();
    expect(screen.getByLabelText('Open Slots: 3. View filtered schedule.')).toBeInTheDocument();
    expect(screen.getByLabelText('Pending Changes: 4. View filtered schedule.')).toBeInTheDocument();
    expect(screen.getByLabelText('Incomplete Closeouts: 5. View filtered schedule.')).toBeInTheDocument();
    expect(screen.getByLabelText('Workload Balance: 6. View filtered schedule.')).toBeInTheDocument();
    expect(screen.getByLabelText('Special Operations: 7. View filtered schedule.')).toBeInTheDocument();
    expect(getWidgetSummary).toHaveBeenCalledTimes(1);
  });

  it('opens Today’s Staffing on today alone, and the other tiles on their window', async () => {
    getWidgetPreferences.mockResolvedValue({ widgets: { today_staffing: { horizon_days: 30, station_id: '2' } } });
    const user = userEvent.setup();
    renderWidget();

    await user.click(await screen.findByLabelText('Today’s Staffing: 11. View filtered schedule.'));
    expect(new URLSearchParams(window.location.search).get('horizon_days')).toBe('1');
    expect(new URLSearchParams(window.location.search).get('station_id')).toBe('2');

    await user.click(screen.getByLabelText('Open Slots: 3. View filtered schedule.'));
    expect(new URLSearchParams(window.location.search).get('horizon_days')).toBe('14');
  });

  it('requests one summary for each distinct saved filter set', async () => {
    getWidgetPreferences.mockResolvedValue({
      widgets: {
        today_staffing: { horizon_days: 30, station_id: 'station-1' },
        open_slots: { horizon_days: 14, platoon: 'A' },
      },
    });

    renderWidget();

    await screen.findByLabelText('Today’s Staffing: 11. View filtered schedule.');
    expect(getWidgetSummary).toHaveBeenCalledTimes(3);
    expect(getWidgetSummary).toHaveBeenCalledWith(expect.objectContaining({ station_id: 'station-1' }));
    expect(getWidgetSummary).toHaveBeenCalledWith(expect.objectContaining({ platoon: 'A' }));
    expect(getWidgetSummary.mock.calls.some(([filters]) => !('station_id' in filters) && !('platoon' in filters))).toBe(
      true
    );
  });

  it('shows the disabled state instead of actionable totals', async () => {
    getWidgetSummary.mockResolvedValue({ ...summary, scheduling_enabled: false });
    renderWidget();
    expect(await screen.findByText('Scheduling is disabled for this organization.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Today’s Staffing: 11. View filtered schedule.')).not.toBeInTheDocument();
  });

  it('saves defaults for the selected widget and reloads validated preferences', async () => {
    getWidgetPreferences.mockResolvedValue({
      widgets: {},
      available_station_ids: ['station-1', 'station-2'],
      available_platoons: ['A', 'B'],
    });
    const user = userEvent.setup();
    renderWidget();
    await screen.findByLabelText('Today’s Staffing: 11. View filtered schedule.');
    await user.selectOptions(screen.getByLabelText('Station'), 'station-1');
    await user.selectOptions(screen.getByLabelText('Platoon'), 'A');
    await user.selectOptions(screen.getByLabelText('Days'), '30');
    await user.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() =>
      expect(saveWidgetPreferences).toHaveBeenCalledWith({
        widgets: { today_staffing: { station_id: 'station-1', platoon: 'A', horizon_days: 30 } },
      })
    );
    expect(toastSuccess).toHaveBeenCalledWith('Widget defaults saved');
  });

  it('offers only the stations and platoons the department has, with an all option', async () => {
    getWidgetPreferences.mockResolvedValue({
      widgets: {},
      available_station_ids: [],
      available_platoons: ['A', 'B'],
    });
    renderWidget();
    await screen.findByLabelText('Today’s Staffing: 11. View filtered schedule.');

    // No shift carries a station, so a station filter could only ever be refused.
    expect(screen.queryByLabelText('Station')).not.toBeInTheDocument();
    const platoon = screen.getByLabelText('Platoon');
    expect(platoon.tagName).toBe('SELECT');
    expect([...(platoon as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['All platoons', 'A', 'B']);
  });

  it('labels today’s staffing as today rather than as the rolling window', async () => {
    renderWidget();
    const today = await screen.findByLabelText('Today’s Staffing: 11. View filtered schedule.');
    expect(today).toHaveTextContent('Today');
    expect(today).not.toHaveTextContent('14-day window');
    expect(screen.getByLabelText('Open Slots: 3. View filtered schedule.')).toHaveTextContent('14-day window');
  });

  it('reports permission loss or removed-filter failures without retaining a false success state', async () => {
    getWidgetPreferences.mockRejectedValue(new Error('Forbidden'));
    renderWidget();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(screen.getByRole('alert')).toHaveTextContent('Forbidden');
    expect(screen.queryByLabelText(/View filtered schedule/)).not.toBeInTheDocument();
  });
});
