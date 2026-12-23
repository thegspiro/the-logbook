import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { HistoricalImportDetail } from '../../../modules/integrations/types/historicalImport';

const mocks = vi.hoisted(() => ({
  getAdminPreview: vi.fn(),
  getTrainingPreview: vi.fn(),
  getDrillPreview: vi.fn(),
  getMeetingPreview: vi.fn(),
  getStaffing: vi.fn(),
}));

vi.mock('../../../modules/integrations/services/historicalImportApi', () => ({ historicalImportService: mocks }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import AdminHoursSection from './AdminHoursSection';
import DrillsSection from './DrillsSection';
import MeetingsSection from './MeetingsSection';
import StaffingSection from './StaffingSection';
import TrainingSection from './TrainingSection';

const detail: HistoricalImportDetail = {
  import: {
    id: 'hist-1',
    status: 'routed',
    source_filename: 'hours.csv',
    source_system: 'Hours database',
    timezone: 'America/New_York',
    row_count: 5,
  },
  headers: ['VID', 'Training', 'Admin'],
  column_mapping: { membership_number: 'VID' },
  hour_columns: { Training: 'training', Admin: 'admin' },
  call_columns: {},
  fields: ['membership_number'],
  record_types: ['shift', 'on_call', 'training', 'admin', 'ignore'],
  importable_types: ['shift', 'on_call', 'admin', 'training'],
  call_types: [],
  routing: { rows: 5, skipped: 0, with_errors: 0, errors: [], notes: {}, types: {} },
  rows_imported: 0,
  batches: [],
  settings_locked: false,
};

describe('an import step whose preview fails to load', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
  });

  it.each([
    ['administrative hours', AdminHoursSection, mocks.getAdminPreview],
    ['training', TrainingSection, mocks.getTrainingPreview],
    ['drills', DrillsSection, mocks.getDrillPreview],
    ['meetings', MeetingsSection, mocks.getMeetingPreview],
    ['staffing', StaffingSection, mocks.getStaffing],
  ])('%s: says so and can be tried again', async (_name, Section, read) => {
    read.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <Section detail={detail} />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: /^Set up/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This step could not be loaded.');
    expect(screen.queryByText(/^Reading the file/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });
});
