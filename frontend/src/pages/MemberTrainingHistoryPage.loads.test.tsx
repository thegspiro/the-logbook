/**
 * App review B18 pass 8: the history page between members, and the Files
 * dialog on a voided record or a failed load.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { TrainingRecord } from '../types/training';

const mockGetRecords = vi.fn();
const mockGetUser = vi.fn();
const mockGetRecordAttachments = vi.fn();
let mockUserId = 'member-1';

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useParams: () => ({ userId: mockUserId }),
}));

vi.mock('../services/api', () => ({
  trainingService: {
    getRecords: (...args: unknown[]) => mockGetRecords(...args) as unknown,
    voidRecord: vi.fn(),
    updateRecord: vi.fn(),
  },
  userService: {
    getUserWithRoles: (...args: unknown[]) => mockGetUser(...args) as unknown,
  },
  trainingModuleConfigService: {
    getMemberRequirements: () => new Promise(() => undefined),
  },
}));

vi.mock('../services/trainingServices', () => ({
  reportExportService: { exportReport: vi.fn() },
  documentService: {
    getRecordAttachments: (...args: unknown[]) => mockGetRecordAttachments(...args) as unknown,
    uploadAttachment: vi.fn(),
    getAttachmentDownloadUrl: vi.fn(),
    deleteAttachment: vi.fn(),
  },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: () => true }),
}));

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
  status: 'completed',
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
  ...overrides,
});

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe('MemberTrainingHistoryPage — moving between members', () => {
  beforeEach(() => {
    mockUserId = 'member-1';
    mockGetRecords.mockReset();
    mockGetUser.mockReset();
    mockGetUser.mockImplementation((id: string) =>
      Promise.resolve({ id, full_name: id === 'member-1' ? 'Pat Member' : 'Sam Other', username: id })
    );
  });

  it('shows the member last opened, whatever order the answers arrive in', async () => {
    const first = deferred<TrainingRecord[]>();
    const second = deferred<TrainingRecord[]>();
    mockGetRecords.mockImplementation(({ user_id }: { user_id: string }) =>
      user_id === 'member-1' ? first.promise : second.promise
    );
    const { rerender } = renderWithRouter(<MemberTrainingHistoryPage />);

    mockUserId = 'member-2';
    rerender(<MemberTrainingHistoryPage />);
    second.resolve([record({ id: 'rec-2', user_id: 'member-2', course_name: 'Pump Operations' })]);
    expect(await screen.findByText('Pump Operations')).toBeInTheDocument();

    first.resolve([record({ course_name: 'HIPAA Awareness' })]);
    await first.promise;
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.queryByText('HIPAA Awareness')).not.toBeInTheDocument();
    expect(screen.getByText('Pump Operations')).toBeInTheDocument();
  });
});

describe('MemberTrainingHistoryPage — the Files dialog', () => {
  beforeEach(() => {
    mockUserId = 'member-1';
    mockGetUser.mockReset();
    mockGetUser.mockResolvedValue({ id: 'member-1', full_name: 'Pat Member', username: 'pat' });
    mockGetRecords.mockReset();
    mockGetRecordAttachments.mockReset();
    mockGetRecordAttachments.mockResolvedValue({ record_id: 'rec-1', attachments: [] });
  });

  it('offers no upload on a voided record, which the server refuses', async () => {
    mockGetRecords.mockResolvedValue([
      record({ status: 'cancelled', voided_at: '2026-10-07T20:00:00Z', void_reason: 'Entered twice' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.click(await screen.findByRole('button', { name: 'Files for HIPAA Awareness' }));
    await waitFor(() => expect(mockGetRecordAttachments).toHaveBeenCalled());

    expect(screen.queryByText('Upload certificate')).not.toBeInTheDocument();
    expect(screen.getByText(/voided/i, { selector: '[role="dialog"] *' })).toBeInTheDocument();
  });

  it('still offers an upload on a record in force', async () => {
    mockGetRecords.mockResolvedValue([record()]);
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.click(await screen.findByRole('button', { name: 'Files for HIPAA Awareness' }));

    expect(await screen.findByText('Upload certificate')).toBeInTheDocument();
  });

  it('lets a keyboard user reach the upload', async () => {
    // App review B18 pass 9 (TR2-51): the input was display:none inside its
    // label, so Tab skipped it and only a pointer could upload.
    mockGetRecords.mockResolvedValue([record()]);
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.click(await screen.findByRole('button', { name: 'Files for HIPAA Awareness' }));

    const input = await screen.findByLabelText('Upload certificate');
    expect(input).toHaveAttribute('type', 'file');
    expect(input).not.toHaveClass('hidden');
    expect(input).toHaveClass('sr-only');
  });

  it('says the files could not be loaded instead of that there are none', async () => {
    mockGetRecords.mockResolvedValue([record()]);
    mockGetRecordAttachments.mockReset();
    mockGetRecordAttachments.mockRejectedValue(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingHistoryPage />);

    await user.click(await screen.findByRole('button', { name: 'Files for HIPAA Awareness' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i);
    expect(screen.queryByText('No attachments yet.')).not.toBeInTheDocument();
  });
});
