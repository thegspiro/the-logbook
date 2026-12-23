import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { AdminPreview, HistoricalImportDetail } from '../../../modules/integrations/types/historicalImport';

const mockPreview = vi.fn();
const mockSettings = vi.fn();
const mockMembers = vi.fn();
const mockCommit = vi.fn();
const mockCreateCategory = vi.fn();

vi.mock('../../../modules/integrations/services/historicalImportApi', () => ({
  historicalImportService: {
    getAdminPreview: (...a: unknown[]) => mockPreview(...a) as unknown,
    updateAdminSettings: (...a: unknown[]) => mockSettings(...a) as unknown,
    updateMembers: (...a: unknown[]) => mockMembers(...a) as unknown,
    commitAdmin: (...a: unknown[]) => mockCommit(...a) as unknown,
  },
}));

vi.mock('../../../modules/admin-hours/services/api', () => ({
  adminHoursCategoryService: { create: (...a: unknown[]) => mockCreateCategory(...a) as unknown },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import AdminHoursSection from './AdminHoursSection';
import { announceStepChanged } from './stepChanged';

const detail: HistoricalImportDetail = {
  import: {
    id: 'hist-1',
    status: 'draft',
    source_filename: 'FCVFDHours.csv',
    source_system: 'Hours database',
    timezone: 'America/New_York',
    row_count: 4,
  },
  headers: ['VID', 'Admin', 'PubEd', 'AdminActivity', 'OperationSanta', 'BDParty'],
  column_mapping: { membership_number: 'VID' },
  hour_columns: { Admin: 'admin', PubEd: 'admin' },
  call_columns: {},
  fields: ['membership_number'],
  record_types: ['shift', 'on_call', 'training', 'admin', 'ignore'],
  importable_types: ['shift', 'on_call', 'admin'],
  call_types: [],
  routing: { rows: 4, skipped: 0, with_errors: 0, errors: [], notes: {}, types: {} },
  rows_imported: 0,
  batches: [],
  settings_locked: false,
};

const preview = (overrides: Partial<AdminPreview> = {}): AdminPreview => ({
  settings: {
    description_columns: ['AdminActivity'],
    flag_categories: [
      { column: 'BDParty', category_id: 'cat-outreach' },
      { column: 'OperationSanta', category_id: 'cat-santa' },
    ],
    default_categories: { Admin: 'cat-admin', PubEd: 'cat-outreach' },
  },
  categories: [
    { id: 'cat-admin', name: 'Administrative Work', is_active: true },
    { id: 'cat-outreach', name: 'Community Outreach', is_active: true },
    { id: 'cat-santa', name: 'SantaMobile', is_active: true },
  ],
  pending_records: 36105,
  already_imported: 0,
  by_category: [{ category_id: 'cat-admin', name: 'Administrative Work', records: 22626, hours: 48706.5 }],
  uncategorized: 0,
  flag_conflicts: 34,
  problems: [],
  problem_count: 0,
  members: [],
  member_options: [{ id: 'u-1', name: 'Alice Ng', membership_number: '101', status: 'active' }],
  can_commit: true,
  result: null,
  ...overrides,
});

const openSection = async () => {
  const user = userEvent.setup();
  render(
    <ConfirmProvider>
      <AdminHoursSection detail={detail} />
    </ConfirmProvider>
  );
  await user.click(screen.getByRole('button', { name: 'Set up administrative hours' }));
  await screen.findByText(/36,105 entries to import/);
  return user;
};

describe('AdminHoursSection', () => {
  beforeEach(() => {
    for (const mock of [mockPreview, mockSettings, mockMembers, mockCommit, mockCreateCategory]) mock.mockReset();
    mockPreview.mockResolvedValue(preview());
    mockSettings.mockImplementation(() => Promise.resolve(preview()));
    mockMembers.mockImplementation(() => Promise.resolve(preview()));
    mockCommit.mockResolvedValue(preview({ result: { entries_created: 36105, members_created: 0 } }));
    mockCreateCategory.mockResolvedValue({ id: 'cat-new', name: 'SantaMobile' });
  });

  it('loads the preview only when opened', async () => {
    render(
      <ConfirmProvider>
        <AdminHoursSection detail={detail} />
      </ConfirmProvider>
    );
    expect(mockPreview).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Set up administrative hours' }));
    await waitFor(() => expect(mockPreview).toHaveBeenCalledWith('hist-1'));
    expect(await screen.findByText(/34 rows have more than one set/)).toBeInTheDocument();
  });

  it('reorders flag rules, since the first set flag wins', async () => {
    const user = await openSection();
    await user.click(screen.getByRole('button', { name: 'Move OperationSanta up' }));
    await user.click(screen.getByRole('button', { name: 'Save rules' }));

    await waitFor(() =>
      expect(mockSettings).toHaveBeenCalledWith('hist-1', {
        description_columns: ['AdminActivity'],
        flag_categories: [
          { column: 'OperationSanta', category_id: 'cat-santa' },
          { column: 'BDParty', category_id: 'cat-outreach' },
        ],
        default_categories: { Admin: 'cat-admin', PubEd: 'cat-outreach' },
      })
    );
  });

  it('reads the rows again after another step, keeping rules not saved yet', async () => {
    const user = await openSection();
    await user.click(screen.getByRole('button', { name: 'Move OperationSanta up' }));
    mockPreview.mockResolvedValue(preview({ pending_records: 12 }));

    act(() => announceStepChanged('training'));

    expect(await screen.findByText(/12 entries to import/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save rules' }));
    await waitFor(() => expect(mockSettings).toHaveBeenCalled());
    const saved = mockSettings.mock.calls[0]?.[1] as AdminPreview['settings'];
    expect(saved.flag_categories.map((r) => r.column)).toEqual(['OperationSanta', 'BDParty']);
  });

  it('creates every unmatched member as archived in one step', async () => {
    mockPreview.mockResolvedValue(
      preview({
        can_commit: false,
        members: [
          {
            key: 'number:6178',
            display_name: '',
            membership_number: '6178',
            status: 'unmatched',
            reason: '',
            candidate_ids: [],
            new_first_name: '',
            new_last_name: '',
            row_count: 12,
          },
        ],
      })
    );
    const user = await openSection();
    expect(screen.getByRole('button', { name: 'Import administrative hours' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Create all unmatched as archived' }));

    expect(mockMembers).toHaveBeenCalledWith('hist-1', { 'number:6178': { action: 'create' } });
  });

  it('creates a missing category', async () => {
    const user = await openSection();
    await user.type(screen.getByLabelText('New Admin Hours category'), 'SantaMobile');
    await user.click(screen.getByRole('button', { name: 'Create category' }));

    await waitFor(() => expect(mockCreateCategory).toHaveBeenCalledWith({ name: 'SantaMobile' }));
  });

  it('imports only after confirmation', async () => {
    const user = await openSection();
    await user.click(screen.getByRole('button', { name: 'Import administrative hours' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('36,105 approved Admin Hours entries');
    // Nothing is deleted, so the dialog is not drawn as a deletion.
    expect(within(dialog).getByRole('button', { name: 'Import entries' })).toHaveClass('bg-blue-600');
    await user.click(within(dialog).getByRole('button', { name: 'Import entries' }));

    await waitFor(() => expect(mockCommit).toHaveBeenCalledWith('hist-1', null));
    expect(await screen.findByText(/Imported 36,105 entries/)).toBeInTheDocument();
  });

  it('reads the file again when the columns are re-sorted', async () => {
    const user = userEvent.setup();
    const section = (shown: HistoricalImportDetail) => (
      <ConfirmProvider>
        <AdminHoursSection detail={shown} />
      </ConfirmProvider>
    );
    const { rerender } = render(section(detail));
    await user.click(screen.getByRole('button', { name: 'Set up administrative hours' }));
    await screen.findByText(/36,105 entries to import/);

    let answer: (value: AdminPreview) => void = () => undefined;
    mockPreview.mockReturnValue(new Promise<AdminPreview>((resolve) => (answer = resolve)));
    rerender(section({ ...detail, hour_columns: { ...detail.hour_columns, BDParty: 'admin' } }));

    // Nothing worked out from the old columns can be imported meanwhile.
    expect(screen.queryByRole('button', { name: 'Import administrative hours' })).not.toBeInTheDocument();
    answer(preview({ pending_records: 40000 }));
    expect(await screen.findByText(/40,000 entries to import/)).toBeInTheDocument();
    expect(mockPreview).toHaveBeenCalledTimes(2);
  });

  describe('rows over 1,000 hours', () => {
    beforeEach(() => {
      mockPreview.mockResolvedValue(
        preview({ long_rows: ['Line 12: 1200 hours.'], long_row_count: 1, long_rows_key: 'rows-12' })
      );
    });

    it('lists them and imports only once they are confirmed', async () => {
      const user = await openSection();
      expect(screen.getByText('Line 12: 1200 hours.')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Import administrative hours' }));
      await user.click(await screen.findByRole('button', { name: 'They are correct' }));
      await user.click(await screen.findByRole('button', { name: 'Import entries' }));

      await waitFor(() => expect(mockCommit).toHaveBeenCalledWith('hist-1', 'rows-12'));
    });

    it('imports nothing when the importer goes back to check', async () => {
      const user = await openSection();
      await user.click(screen.getByRole('button', { name: 'Import administrative hours' }));
      await user.click(await screen.findByRole('button', { name: 'Go back and check' }));

      expect(screen.queryByRole('button', { name: 'Import entries' })).not.toBeInTheDocument();
      expect(mockCommit).not.toHaveBeenCalled();
    });
  });
});
