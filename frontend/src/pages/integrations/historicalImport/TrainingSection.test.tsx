import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { HistoricalImportDetail, TrainingPreview } from '../../../modules/integrations/types/historicalImport';

const mockPreview = vi.fn();
const mockSettings = vi.fn();
const mockAccept = vi.fn();
const mockCommit = vi.fn();
const mockMembers = vi.fn();
const mockUndoPreview = vi.fn();

vi.mock('../../../modules/integrations/services/historicalImportApi', () => ({
  historicalImportService: {
    getTrainingPreview: (...a: unknown[]) => mockPreview(...a) as unknown,
    updateTrainingSettings: (...a: unknown[]) => mockSettings(...a) as unknown,
    acceptSuggestedCourses: (...a: unknown[]) => mockAccept(...a) as unknown,
    commitTraining: (...a: unknown[]) => mockCommit(...a) as unknown,
    updateMembers: (...a: unknown[]) => mockMembers(...a) as unknown,
    getUndoPreview: (...a: unknown[]) => mockUndoPreview(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import TrainingSection from './TrainingSection';
import { announceStepChanged } from './stepChanged';

const undoView = (committed: boolean) => ({
  steps: {
    training: { committed, blocked_by: [], removable: 12, kept_total: 0, kept: [], already_gone: 0 },
  },
  members_created: 0,
});

const detail: HistoricalImportDetail = {
  import: {
    id: 'hist-1',
    status: 'routed',
    source_filename: 'FCVFDHours.csv',
    source_system: 'Hours database',
    timezone: 'America/New_York',
    row_count: 5,
  },
  headers: ['VID', 'Training', 'TrainingSubject', 'TrainingInstructor', 'Instructor'],
  column_mapping: { membership_number: 'VID' },
  hour_columns: { Training: 'training' },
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

const preview = (overrides: Partial<TrainingPreview> = {}): TrainingPreview => ({
  settings: {
    subject_column: 'TrainingSubject',
    instructor_column: 'TrainingInstructor',
    taught_column: 'Instructor',
    provider_patterns: ['targetsolution', 'vector'],
    unmatched_provider_action: null,
    subject_courses: {},
  },
  headers: detail.headers,
  pending_records: 29610,
  already_imported: 0,
  provider_rows: 1573,
  provider_matched: 11,
  provider_unmatched: 1562,
  subject_count: 12124,
  subjects_mapped: 0,
  records_mapped: 0,
  subjects: [
    {
      key: 'emt b',
      subject: 'EMT-B',
      records: 450,
      hours: 1800,
      course_id: null,
      course_name: '',
      suggested_course_id: 'c-emt',
    },
  ],
  subject_total: 1,
  courses: [{ id: 'c-emt', name: 'EMT-B', training_type: 'certification' }],
  problems: [],
  problem_count: 0,
  members: [],
  member_options: [],
  can_commit: false,
  result: null,
  ...overrides,
});

const openSection = async () => {
  const user = userEvent.setup();
  render(
    <ConfirmProvider>
      <TrainingSection detail={detail} />
    </ConfirmProvider>
  );
  await user.click(screen.getByRole('button', { name: 'Set up training' }));
  await screen.findByText(/29,610 records to import/);
  return user;
};

describe('TrainingSection', () => {
  it('reads the rows again after another step changes who the members are', async () => {
    await openSection();
    mockPreview.mockResolvedValue(preview({ pending_records: 7 }));

    act(() => announceStepChanged('admin'));

    expect(await screen.findByText(/7 records to import/)).toBeInTheDocument();
  });

  beforeEach(() => {
    for (const mock of [mockPreview, mockSettings, mockAccept, mockCommit, mockMembers, mockUndoPreview])
      mock.mockReset();
    mockUndoPreview.mockResolvedValue(undoView(false));
    mockPreview.mockResolvedValue(preview());
    mockSettings.mockResolvedValue(preview());
    mockAccept.mockResolvedValue(9);
    mockCommit.mockResolvedValue(preview({ result: { records_created: 29610 } }));
  });

  it('counts one of anything as one', async () => {
    mockPreview.mockResolvedValue(
      preview({
        pending_records: 1,
        provider_rows: 2,
        provider_matched: 1,
        provider_unmatched: 1,
        subject_count: 1,
        records_mapped: 1,
        result: { records_created: 1, members_created: 1 },
        can_commit: true,
      })
    );
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <TrainingSection detail={detail} />
      </ConfirmProvider>
    );
    await user.click(screen.getByRole('button', { name: 'Set up training' }));

    expect(await screen.findByText('1 record to import')).toBeInTheDocument();
    expect(screen.getByText('Imported 1 training record and 1 former member.')).toBeInTheDocument();
    expect(screen.getByText('1 subject; 0 mapped, covering 1 record.')).toBeInTheDocument();
    expect(
      screen.getByText(/1 matches a record the provider sync .* and is left out\. 1 matches nothing/)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Import training records' }));
    expect(
      await screen.findByText(/This writes 1 completed training record\. 1 row a provider sync already recorded is/)
    ).toBeInTheDocument();
  });

  it('loads the first page of subjects when opened', async () => {
    await openSection();
    expect(mockPreview).toHaveBeenCalledWith('hist-1', { search: '', offset: 0, limit: 25 });
    expect(screen.getByText(/1,562 match nothing synced/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import training records' })).toBeDisabled();
  });

  it('asks what to do with provider rows nothing synced matches', async () => {
    const user = await openSection();
    await user.click(screen.getByLabelText(/Leave them out/));

    await waitFor(() => expect(mockSettings).toHaveBeenCalledWith('hist-1', { unmatched_provider_action: 'skip' }));
  });

  it('maps a subject to its suggested course', async () => {
    const user = await openSection();
    await user.click(screen.getByRole('button', { name: 'Use EMT-B' }));

    await waitFor(() => expect(mockSettings).toHaveBeenCalledWith('hist-1', { subject_courses: { 'emt b': 'c-emt' } }));
  });

  it('puts a subject back to as written', async () => {
    mockPreview.mockResolvedValue(
      preview({
        subjects: [
          {
            key: 'emt b',
            subject: 'EMT-B',
            records: 450,
            hours: 1800,
            course_id: 'c-emt',
            course_name: 'EMT-B',
            suggested_course_id: 'c-emt',
          },
        ],
      })
    );
    const user = await openSection();
    await user.selectOptions(screen.getByLabelText('Course for EMT-B'), 'Import as written');

    await waitFor(() => expect(mockSettings).toHaveBeenCalledWith('hist-1', { subject_courses: { 'emt b': null } }));
  });

  it('accepts every suggestion at once', async () => {
    const user = await openSection();
    await user.click(screen.getByRole('button', { name: 'Accept all suggestions' }));

    await waitFor(() => expect(mockAccept).toHaveBeenCalledWith('hist-1'));
  });

  it('imports only after confirmation', async () => {
    mockPreview.mockResolvedValue(
      preview({
        can_commit: true,
        settings: { ...preview().settings, unmatched_provider_action: 'import' },
      })
    );
    const user = await openSection();
    await user.click(screen.getByRole('button', { name: 'Import training records' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('29,610 completed training records');
    // Nothing is deleted, so the dialog is not drawn as a deletion.
    expect(within(dialog).getByRole('button', { name: 'Import records' })).toHaveClass('bg-blue-800');
    await user.click(within(dialog).getByRole('button', { name: 'Import records' }));

    await waitFor(() => expect(mockCommit).toHaveBeenCalledWith('hist-1'));
    expect(await screen.findByText(/Imported 29,610 training records/)).toBeInTheDocument();
  });

  it('says which rows were left for another officer', async () => {
    mockPreview.mockResolvedValue(preview({ result: { records_created: 12, own_records_skipped: 3 } }));
    await openSection();

    expect(screen.getByText(/3 of the rows are yours\. Another officer has to import those\./)).toBeInTheDocument();
  });

  it('says when one row was left for another officer', async () => {
    mockPreview.mockResolvedValue(preview({ result: { records_created: 12, own_records_skipped: 1 } }));
    await openSection();

    expect(screen.getByText(/1 of the rows is yours\. Another officer has to import it\./)).toBeInTheDocument();
  });

  it('says nothing about own rows when there are none', async () => {
    mockPreview.mockResolvedValue(preview({ result: { records_created: 12, own_records_skipped: 0 } }));
    await openSection();

    expect(screen.queryByText(/are yours/)).not.toBeInTheDocument();
  });

  it('offers the undo as soon as the records are imported', async () => {
    mockPreview.mockResolvedValue(
      preview({
        can_commit: true,
        settings: { ...preview().settings, unmatched_provider_action: 'import' },
      })
    );
    const user = await openSection();
    expect(screen.queryByRole('button', { name: 'Undo this step' })).not.toBeInTheDocument();
    mockUndoPreview.mockResolvedValue(undoView(true));

    await user.click(screen.getByRole('button', { name: 'Import training records' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Import records' }));

    expect(await screen.findByRole('button', { name: 'Undo this step' })).toBeEnabled();
  });
});
