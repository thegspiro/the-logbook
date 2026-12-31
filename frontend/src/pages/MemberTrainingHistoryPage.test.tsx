import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { TrainingRecord } from '../types/training';

const mockGetRecords = vi.fn();
const mockVoidRecord = vi.fn();
const mockUpdateRecord = vi.fn();
const mockGetUser = vi.fn();
const mockExportReport = vi.fn();
const mockGetRecordAttachments = vi.fn();
const mockDeleteAttachment = vi.fn();
let mockPermissions: string[] = [];
let mockStation: { id: string } | null = null;

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useParams: () => ({ userId: 'member-1' }),
}));

vi.mock('../services/api', () => ({
  trainingService: {
    getRecords: (...args: unknown[]) => mockGetRecords(...args) as unknown,
    voidRecord: (...args: unknown[]) => mockVoidRecord(...args) as unknown,
    updateRecord: (...args: unknown[]) => mockUpdateRecord(...args) as unknown,
  },
  userService: {
    getUserWithRoles: (...args: unknown[]) => mockGetUser(...args) as unknown,
  },
  // The officer's requirements section loads on its own; these tests are
  // about the records below it.
  trainingModuleConfigService: {
    getMemberRequirements: () =>
      Promise.resolve({
        user_id: 'member-1',
        as_of: '2026-10-21',
        leave_month_rule: 'full_month',
        requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: null },
        requirements_detail: [],
        leaves_of_absence: [],
      }),
  },
}));

vi.mock('../services/trainingServices', () => ({
  reportExportService: { exportReport: (...args: unknown[]) => mockExportReport(...args) as unknown },
  documentService: {
    getRecordAttachments: (...args: unknown[]) => mockGetRecordAttachments(...args) as unknown,
    uploadAttachment: vi.fn(),
    getAttachmentDownloadUrl: vi.fn(),
    deleteAttachment: (...args: unknown[]) => mockDeleteAttachment(...args) as unknown,
  },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: unknown }) => unknown) =>
    selector({ user: { station: mockStation }, checkPermission: (p: string) => mockPermissions.includes(p) }),
}));

// The page's period windows are measured from "today"; pin it so a record
// dated 2026-09-01 stays inside "This Year" whenever the suite runs.
vi.mock('../utils/dateFormatting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/dateFormatting')>()),
  getTodayLocalDate: () => '2026-11-06',
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import MemberTrainingHistoryPage from './MemberTrainingHistoryPage';

const record = (overrides: Partial<TrainingRecord> = {}): TrainingRecord => ({
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'member-1',
  course_name: 'HIPAA Awareness',
  training_type: 'continuing_education',
  completion_date: '2026-09-01',
  hours_completed: 1,
  credit_hours: 1,
  expiration_date: '2027-09-01',
  certification_number: 'C-1',
  status: 'completed',
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
  ...overrides,
});

describe('MemberTrainingHistoryPage officer corrections', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRecords.mockReset();
    mockGetRecords.mockResolvedValue([record()]);
    mockVoidRecord.mockReset();
    mockVoidRecord.mockResolvedValue(undefined);
    mockUpdateRecord.mockReset();
    mockUpdateRecord.mockResolvedValue(record());
    mockGetUser.mockReset();
    mockGetUser.mockResolvedValue({ id: 'member-1', full_name: 'Pat Member', username: 'pat' });
    mockPermissions = ['training.manage'];
    mockStation = null;
  });

  it('offers no change to a record at a shared station', async () => {
    mockStation = { id: 's1' };
    renderWithRouter(<MemberTrainingHistoryPage />);

    expect(await screen.findByText('HIPAA Awareness')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit HIPAA Awareness' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Void HIPAA Awareness' })).not.toBeInTheDocument();
  });

  it('voids a record only with a reason, then reloads the history', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.click(await screen.findByRole('button', { name: 'Void HIPAA Awareness' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Void record' }));
    expect(mockVoidRecord).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/Reason/), 'Completed by another member');
    await user.click(within(dialog).getByRole('button', { name: 'Void record' }));

    await waitFor(() => {
      expect(mockVoidRecord).toHaveBeenCalledWith('rec-1', 'Completed by another member');
    });
    await waitFor(() => {
      expect(mockGetRecords).toHaveBeenCalledTimes(2);
    });
  });

  it('shows a voided record with its reason and offers no actions on it', async () => {
    mockGetRecords.mockResolvedValue([
      record({ status: 'cancelled', voided_at: '2026-10-07T20:00:00Z', void_reason: 'Completed by another member' }),
    ]);
    renderWithRouter(<MemberTrainingHistoryPage />);

    expect(await screen.findByText('Voided', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Reason: Completed by another member')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Void HIPAA Awareness' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit HIPAA Awareness' })).not.toBeInTheDocument();
  });

  it('offers no corrections without training.manage', async () => {
    mockPermissions = [];
    renderWithRouter(<MemberTrainingHistoryPage />);

    expect(await screen.findByText('HIPAA Awareness')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Void HIPAA Awareness' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit HIPAA Awareness' })).not.toBeInTheDocument();
  });

  it('saves every field the form owns, clearing a blanked one, with the note to the member', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.click(await screen.findByRole('button', { name: 'Edit HIPAA Awareness' }));
    const dialog = screen.getByRole('dialog');
    const hours = within(dialog).getByLabelText('Hours completed');
    await user.clear(hours);
    await user.type(hours, '0.5');
    await user.clear(within(dialog).getByLabelText('Expiration date'));
    await user.type(within(dialog).getByLabelText(/Note to the member/), 'Provider credits half an hour');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(mockUpdateRecord).toHaveBeenCalledWith(
        'rec-1',
        {
          course_name: 'HIPAA Awareness',
          training_type: 'continuing_education',
          completion_date: '2026-09-01',
          hours_completed: 0.5,
          credit_hours: 1,
          expiration_date: null,
          certification_number: 'C-1',
        },
        'Provider credits half an hour'
      );
    });
  });
});

// A scheduled record has no completion date; the key is removed rather than
// set to undefined, which exactOptionalPropertyTypes rejects.
const undated = (r: TrainingRecord): TrainingRecord => {
  const copy = { ...r };
  delete copy.completion_date;
  return copy;
};

const statValue = (label: string): string | null | undefined =>
  screen.getByText(label, { selector: 'p' }).nextElementSibling?.textContent;

describe('MemberTrainingHistoryPage training period', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockReset();
    mockGetUser.mockResolvedValue({ id: 'member-1', full_name: 'Pat Member', username: 'pat' });
    mockExportReport.mockReset();
    mockExportReport.mockResolvedValue(new Blob(['x']));
    mockGetRecords.mockReset();
    mockGetRecords.mockResolvedValue([
      record({ id: 'r-2026', course_name: 'Pump Ops 2026', completion_date: '2026-01-10', hours_completed: 6 }),
      record({ id: 'r-dec', course_name: 'Ladders Dec 2025', completion_date: '2025-12-05', hours_completed: 6.5 }),
      record({ id: 'r-old', course_name: 'Hazmat 2019', completion_date: '2019-04-02', hours_completed: 92 }),
      undated(
        record({
          id: 'r-next',
          course_name: 'Driver Course',
          status: 'scheduled',
          scheduled_date: '2026-12-02',
          hours_completed: 0,
        })
      ),
    ]);
    mockPermissions = [];
  });

  it('scopes the record list and hour totals to this year by default', async () => {
    renderWithRouter(<MemberTrainingHistoryPage />);

    expect(await screen.findByText('Pump Ops 2026')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Training period' })).toHaveValue('year');
    expect(screen.queryByText('Ladders Dec 2025')).not.toBeInTheDocument();
    expect(screen.queryByText('Hazmat 2019')).not.toBeInTheDocument();
    // An upcoming class stays on the page even though it is after today.
    expect(screen.getByText('Driver Course')).toBeInTheDocument();
    expect(statValue('Total Hours')).toBe('6');
    expect(statValue('Completed')).toBe('1');
    expect(statValue('Total Records')).toBe('2');
  });

  it('matches the rolling requirement window with Last 12 Months', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Training period' }), 'last_12_months');

    expect(screen.getByText('Ladders Dec 2025')).toBeInTheDocument();
    expect(screen.queryByText('Hazmat 2019')).not.toBeInTheDocument();
    expect(statValue('Total Hours')).toBe('12.5');
  });

  it('shows the lifetime total only under All Time', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Training period' }), 'lifetime');

    expect(screen.getByText('Hazmat 2019')).toBeInTheDocument();
    expect(statValue('Total Hours')).toBe('104.5');
    expect(statValue('Total Records')).toBe('4');
  });

  it('finds an expired certificate from an earlier year under the Expired filter', async () => {
    const user = userEvent.setup();
    mockGetRecords.mockResolvedValue([
      record({ id: 'r-cpr', course_name: 'CPR 2022', completion_date: '2022-06-01', expiration_date: '2024-06-01' }),
    ]);
    renderWithRouter(<MemberTrainingHistoryPage />);

    expect(await screen.findByText('No training records found')).toBeInTheDocument();
    expect(statValue('Expired')).toBe('1');

    await user.selectOptions(screen.getByRole('combobox', { name: /Filter training records by status/ }), 'expired');

    expect(screen.getByText('CPR 2022')).toBeInTheDocument();
  });

  it('exports the period the page is showing', async () => {
    const user = userEvent.setup();
    // jsdom cannot follow the download link the export clicks.
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Training period' }), 'last_12_months');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));

    await waitFor(() => {
      expect(mockExportReport).toHaveBeenCalledWith({
        report_type: 'individual',
        format: 'csv',
        user_id: 'member-1',
        start_date: '2025-12-01',
        end_date: '2026-11-06',
      });
    });
    click.mockRestore();
  });

  it('ends the PDF with signature lines when the box is ticked', async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.click(await screen.findByRole('checkbox', { name: 'Add signature lines to PDF' }));
    await user.click(screen.getByRole('button', { name: 'Export PDF' }));

    await waitFor(() => {
      expect(mockExportReport).toHaveBeenCalledWith(
        expect.objectContaining({ report_type: 'individual', format: 'pdf', signature_lines: true })
      );
    });
    click.mockRestore();
  });
});

describe('MemberTrainingHistoryPage record list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockReset();
    mockGetUser.mockResolvedValue({ id: 'member-1', full_name: 'Pat Member', username: 'pat' });
    mockGetRecords.mockReset();
    mockPermissions = [];
  });

  it('summarises each record on one line instead of a label per field', async () => {
    const noExpiry = record({ course_code: 'HIPAA-1' });
    delete noExpiry.expiration_date;
    mockGetRecords.mockResolvedValue([noExpiry]);
    renderWithRouter(<MemberTrainingHistoryPage />);

    const list = await screen.findByRole('list', { name: 'Training records' });
    const item = within(list).getByRole('listitem');
    expect(item).toHaveTextContent('Continuing Education · 9/1/2026 · 1 hr');
    expect(within(item).getByText('HIPAA-1')).toBeInTheDocument();
    expect(within(item).queryByText(/Expires/)).not.toBeInTheDocument();
  });

  it('says where each record came from', async () => {
    mockGetRecords.mockResolvedValue([
      record({ id: 'ts', course_name: 'Synced class', source: 'provider', source_label: 'Target Solutions' }),
      record({ id: 'imp', course_name: 'Imported class', source: 'imported', source_label: 'Imported' }),
    ]);
    renderWithRouter(<MemberTrainingHistoryPage />);

    const list = await screen.findByRole('list', { name: 'Training records' });
    const [synced, imported] = within(list).getAllByRole('listitem');
    expect(synced).toHaveTextContent('Continuing Education · 9/1/2026 · 1 hr · Target Solutions');
    expect(imported).toHaveTextContent('Continuing Education · 9/1/2026 · 1 hr · Imported');
  });

  it('does not repeat a course code the imported name already carries', async () => {
    mockGetRecords.mockResolvedValue([
      record({ course_name: 'CAPCE HIPAA Awareness (3088740)', course_code: '3088740' }),
    ]);
    renderWithRouter(<MemberTrainingHistoryPage />);

    expect(await screen.findByText('CAPCE HIPAA Awareness (3088740)')).toBeInTheDocument();
    expect(screen.queryByText('3088740')).not.toBeInTheDocument();
  });

  it('names the expiry date with the verb that matches it', async () => {
    mockGetRecords.mockResolvedValue([
      record({ id: 'a', course_name: 'Old Cert', expiration_date: '2025-01-01' }),
      record({ id: 'b', course_name: 'New Cert', expiration_date: '2028-06-30', hours_completed: 0.5 }),
    ]);
    renderWithRouter(<MemberTrainingHistoryPage />);

    expect(await screen.findByText('Expired 1/1/2025')).toBeInTheDocument();
    expect(screen.getByText('Expires 6/30/2028')).toBeInTheDocument();
    expect(screen.getByText(/0\.5 hrs/)).toBeInTheDocument();
  });
});

describe('MemberTrainingHistoryPage removing a record file', () => {
  const upload = {
    index: 0,
    id: 'entry-1',
    file_name: 'scan.pdf',
    file_type: 'application/pdf',
    file_size: 10,
    uploaded_at: null,
    can_remove: true,
  };
  const certificate = { ...upload, index: 1, id: 'entry-2', file_name: 'certificate.pdf', can_remove: false };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRecords.mockReset();
    mockGetRecords.mockResolvedValue([record()]);
    mockGetUser.mockReset();
    mockGetUser.mockResolvedValue({ id: 'member-1', full_name: 'Pat Member', username: 'pat' });
    mockGetRecordAttachments.mockReset();
    mockGetRecordAttachments.mockResolvedValue({ record_id: 'rec-1', attachments: [upload, certificate] });
    mockDeleteAttachment.mockReset();
    mockDeleteAttachment.mockResolvedValue(undefined);
    mockPermissions = ['training.manage'];
  });

  const openFiles = async (user: ReturnType<typeof userEvent.setup>) => {
    renderWithRouter(<MemberTrainingHistoryPage />);
    await user.click(await screen.findByRole('button', { name: 'Files for HIPAA Awareness' }));
    return screen.findByRole('dialog', { name: 'Attachments' });
  };

  it('offers Remove only where the server says the caller may remove the file', async () => {
    const user = userEvent.setup();
    const dialog = await openFiles(user);

    expect(await within(dialog).findByRole('button', { name: 'Remove scan.pdf' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Remove certificate.pdf' })).not.toBeInTheDocument();
  });

  it('removes the file by its id once confirmed, then reloads the list', async () => {
    const user = userEvent.setup();
    const dialog = await openFiles(user);

    await user.click(await within(dialog).findByRole('button', { name: 'Remove scan.pdf' }));
    await user.click(await screen.findByRole('button', { name: 'Remove file' }));

    await waitFor(() => expect(mockDeleteAttachment).toHaveBeenCalledWith('rec-1', 'entry-1'));
    await waitFor(() => expect(mockGetRecordAttachments).toHaveBeenCalledTimes(2));
  });

  it('shows why a removed certificate is gone, with nothing to download or remove', async () => {
    mockGetRecordAttachments.mockResolvedValue({
      record_id: 'rec-1',
      attachments: [
        {
          index: 0,
          id: 'entry-3',
          file_name: 'old.pdf',
          file_type: null,
          file_size: null,
          uploaded_at: null,
          can_remove: false,
          removed_at: '2026-11-23',
          removed_reason: 'malware',
        },
      ],
    });
    const user = userEvent.setup();
    const dialog = await openFiles(user);

    expect(
      await within(dialog).findByText(/Certificate file removed by the malware scan on .*found to be infected\./)
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('link', { name: /download/i })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /remove old\.pdf/i })).not.toBeInTheDocument();
  });

  it('keeps the file when the confirmation is declined', async () => {
    const user = userEvent.setup();
    const dialog = await openFiles(user);

    await user.click(await within(dialog).findByRole('button', { name: 'Remove scan.pdf' }));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));

    expect(mockDeleteAttachment).not.toHaveBeenCalled();
  });
});

describe('MemberTrainingHistoryPage sorting, filters and badges', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockGetUser.mockResolvedValue({ id: 'member-1', full_name: 'Pat Member', username: 'pat' });
    mockPermissions = [];
    mockGetRecords.mockReset();
    mockGetRecords.mockResolvedValue([
      record({ id: 'a', course_name: 'Aerial Operations' }),
      record({ id: 'z', course_name: 'Zone Command' }),
      record({ id: 'f', course_name: 'Failed Class', status: 'failed', expiration_date: '2026-01-01' }),
      record({ id: 'v', course_name: 'Voided Class', status: 'cancelled', voided_at: '2026-10-01T00:00:00Z' }),
    ]);
  });

  const rows = () => within(screen.getByRole('list', { name: 'Training records' })).getAllByRole('listitem');
  /** The first word of each row's course, in the order shown. */
  const names = () => rows().map((row) => row.textContent?.split(' ')[0]);

  it('sorts Course A-Z from A and Course Z-A from Z', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);
    await screen.findByText('Aerial Operations');

    await user.selectOptions(screen.getByLabelText('Sort training records'), 'Course A-Z');
    expect(names()).toEqual(['Aerial', 'Failed', 'Voided', 'Zone']);
    await user.selectOptions(screen.getByLabelText('Sort training records'), 'Course Z-A');
    expect(names()).toEqual(['Zone', 'Voided', 'Failed', 'Aerial']);
  });

  it('finds failed, cancelled and voided records by status', async () => {
    mockGetRecords.mockResolvedValue([
      record({ id: 'f', course_name: 'Failed Class', status: 'failed' }),
      record({ id: 'c', course_name: 'Cancelled Class', status: 'cancelled' }),
      record({ id: 'v', course_name: 'Voided Class', status: 'cancelled', voided_at: '2026-10-01T00:00:00Z' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);
    await screen.findByText('Failed Class');
    const filter = screen.getByLabelText('Filter training records by status');

    await user.selectOptions(filter, 'Failed');
    expect(names()).toEqual(['Failed']);
    await user.selectOptions(filter, 'Cancelled');
    expect(names()).toEqual(['Cancelled']);
    await user.selectOptions(filter, 'Voided');
    expect(names()).toEqual(['Voided']);
  });

  it('marks only a certificate the member holds as expired, as the Expired count does', async () => {
    renderWithRouter(<MemberTrainingHistoryPage />);
    await screen.findByText('Failed Class');
    const row = rows().find((item) => item.textContent?.includes('Failed Class')) as HTMLElement;
    expect(within(row).queryByText(/^expired$/i)).not.toBeInTheDocument();
    expect(row).not.toHaveTextContent('Expired');
    const voided = rows().find((item) => item.textContent?.includes('Voided Class')) as HTMLElement;
    expect(within(voided).getByText('Voided')).toBeInTheDocument();
  });
});
