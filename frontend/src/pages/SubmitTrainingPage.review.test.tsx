import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import toast from 'react-hot-toast';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import SubmitTrainingPage from './SubmitTrainingPage';

const mockGetConfig = vi.fn();
const mockGetMySubmissions = vi.fn();
const mockGetCategories = vi.fn();
const mockGetRequirementsEnhanced = vi.fn();
const mockCreateSubmission = vi.fn();
const mockUploadAttachment = vi.fn();
const mockSubmitDraft = vi.fn();
const mockCreateWithAttachment = vi.fn();
const mockGetCrewContext = vi.fn();
const mockDeleteAttachment = vi.fn();
const mockGetAttachments = vi.fn();
const mockUpdateSubmission = vi.fn();
const mockDeleteSubmission = vi.fn();

vi.mock('../services/api', () => ({
  trainingSubmissionService: {
    getConfig: (...args: unknown[]) => mockGetConfig(...args) as unknown,
    getCrewRecordingContext: (...args: unknown[]) => mockGetCrewContext(...args) as unknown,
    getMySubmissions: (...args: unknown[]) => mockGetMySubmissions(...args) as unknown,
    createSubmission: (...args: unknown[]) => mockCreateSubmission(...args) as unknown,
    createSubmissionWithAttachment: (...args: unknown[]) => mockCreateWithAttachment(...args) as unknown,
    uploadAttachment: (...args: unknown[]) => mockUploadAttachment(...args) as unknown,
    updateSubmission: (...args: unknown[]) => mockUpdateSubmission(...args) as unknown,
    submitDraft: (...args: unknown[]) => mockSubmitDraft(...args) as unknown,
    deleteSubmission: (...args: unknown[]) => mockDeleteSubmission(...args) as unknown,
    deleteAttachment: (...args: unknown[]) => mockDeleteAttachment(...args) as unknown,
    getAttachments: (...args: unknown[]) => mockGetAttachments(...args) as unknown,
    getAttachmentDownloadUrl: (id: string, attachment: { index: number; id?: string | null }) =>
      `/api/v1/training/submissions/${id}/attachments/${attachment.id ?? attachment.index}/download`,
  },
  trainingService: {
    getCategories: (...args: unknown[]) => mockGetCategories(...args) as unknown,
  },
  trainingProgramService: {
    getRequirementsEnhanced: (...args: unknown[]) => mockGetRequirementsEnhanced(...args) as unknown,
  },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector) => {
    const state = {
      user: {
        id: 'user-1',
        first_name: 'Test',
        last_name: 'User',
        email: 'test@example.com',
        role: { slug: 'member' },
        permissions: [],
      },
    };
    if (typeof selector === 'function') {
      return (selector as (s: typeof state) => unknown)(state);
    }
    return state;
  }),
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const mockConfig = {
  id: 'config-1',
  organization_id: 'org-1',
  require_approval: true,
  auto_approve_under_hours: 2,
  approval_deadline_days: 14,
  notify_officer_on_submit: true,
  notify_member_on_decision: true,
  field_config: {
    course_name: { visible: true, required: true, label: 'Course or class name' },
    training_type: { visible: true, required: true, label: 'Training type' },
    completion_date: { visible: true, required: true, label: 'Date' },
    hours_completed: { visible: true, required: true, label: 'Hours' },
  },
  allowed_training_types: null,
  max_hours_per_submission: 24,
  member_instructions: 'Submit your external training for review.',
};

/** Fill everything the form requires, so a submit attempt actually goes out. */
async function fillRequiredFields(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Course or class name/), 'Wildland S130');
  await user.selectOptions(screen.getByLabelText(/Category/), 'cat-ems');
  await user.type(screen.getByLabelText(/^Date/), '2026-03-12');
  await user.type(screen.getByLabelText(/Instructor/), 'Capt. Alvarez');
  await user.type(screen.getByLabelText(/What it covered/), 'Ground fire behavior.');
}

describe('SubmitTrainingPage — what the screen says matches what happens', () => {
  beforeEach(() => {
    // The form keeps a local draft in sessionStorage (forms review F-6); one
    // test's typing must not come back as the next test's restored draft.
    sessionStorage.clear();
    vi.clearAllMocks();
    mockGetCrewContext.mockReset();
    mockGetCrewContext.mockResolvedValue({ can_record: false, members: [] });
    mockGetConfig.mockResolvedValue(mockConfig);
    mockGetMySubmissions.mockResolvedValue([]);
    mockGetCategories.mockResolvedValue([
      { id: 'cat-ems', name: 'EMS' },
      { id: 'cat-fire', name: 'Fire Suppression' },
      { id: 'cat-child', name: 'Airway', parent_category_id: 'cat-ems' },
    ]);
    mockCreateSubmission.mockResolvedValue({
      id: 'sub-new',
      status: 'pending_review',
      course_name: 'Wildland S130',
      training_type: 'continuing_education',
      completion_date: '2026-03-12',
      hours_completed: 4,
      organization_id: 'org-1',
      submitted_by: 'user-1',
      submitted_at: '2026-03-12T12:00:00Z',
      updated_at: '2026-03-12T12:00:00Z',
    });
    mockUploadAttachment.mockResolvedValue({
      submission_id: 'sub-new',
      attachments: [{ index: 0, file_name: 'certificate.pdf' }],
    });
    mockSubmitDraft.mockResolvedValue({ id: 'sub-new', status: 'pending_review' });
    mockCreateWithAttachment.mockResolvedValue({ id: 'sub-new', status: 'pending_review' });
    mockGetRequirementsEnhanced.mockResolvedValue([
      { id: 'requirement-cpr', name: 'CPR Certification', active: true, requirement_type: 'certification' },
      { id: 'requirement-cpr-duplicate', name: 'CPR Certification', active: true, requirement_type: 'certification' },
      {
        id: 'requirement-driver',
        name: 'Driver Refresher',
        active: true,
        requirement_type: 'courses',
        training_type: 'refresher',
      },
      { id: 'requirement-archived', name: 'Archived Certification', active: false, requirement_type: 'certification' },
    ]);
  });

  const stored = (status: string, overrides: Record<string, unknown> = {}) => ({
    id: 'sub-1',
    course_name: 'Wildland S130',
    training_type: 'continuing_education',
    category_id: 'cat-ems',
    completion_date: '2026-03-12',
    start_time: '09:00:00',
    hours_completed: 4,
    instructor: 'Capt. Alvarez',
    description: 'Ground fire behavior.',
    status,
    attachments: [],
    submitted_at: '2026-03-12T12:00:00Z',
    updated_at: '2026-03-12T12:00:00Z',
    ...overrides,
  });

  const openEdit = async (user: ReturnType<typeof userEvent.setup>, ...rows: unknown[]) => {
    mockGetMySubmissions.mockResolvedValue(rows);
    renderWithRouter(<SubmitTrainingPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit Wildland S130' }));
  };

  describe('the submit button', () => {
    it.each([
      ['draft', 'Submit Training', 'Submit'],
      ['revision_requested', 'Resubmit for Review', 'Resubmit'],
      ['pending_review', 'Update Submission', 'Update'],
    ])('on a %s entry says what it does', async (status, wide, phone) => {
      await openEdit(userEvent.setup(), stored(status));

      expect(await screen.findByRole('button', { name: wide })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: phone })).toBeInTheDocument();
    });

    it('says a returned entry went back for review', async () => {
      mockUpdateSubmission.mockResolvedValue(stored('pending_review'));
      const user = userEvent.setup();
      await openEdit(user, stored('revision_requested'));
      await user.click(await screen.findByRole('button', { name: 'Resubmit for Review' }));

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Sent back to the training officer for review'));
    });
  });

  describe('who reviews it', () => {
    const reviewed = /A training officer reviews this before it lands on your record/;
    const direct = /This goes on your training record right away, unless it could count toward a requirement/;

    it('does not promise an officer for an entry short enough to skip one', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SubmitTrainingPage />);
      expect(await screen.findByText(reviewed)).toBeInTheDocument();

      // The department lets entries of up to 2 hours through.
      await user.click(screen.getByRole('button', { name: '2h' }));

      expect(await screen.findByText(direct)).toBeInTheDocument();
    });

    it('says an officer reviews a certification or a category even with approval off', async () => {
      mockGetConfig.mockResolvedValue({ ...mockConfig, require_approval: false });
      const user = userEvent.setup();
      renderWithRouter(<SubmitTrainingPage />);
      expect(await screen.findByText(direct)).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText(/Category/), 'cat-ems');
      expect(await screen.findByText(reviewed)).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText(/Category/), '');
      await user.selectOptions(screen.getByLabelText(/Training type/), 'certification');
      expect(await screen.findByText(reviewed)).toBeInTheDocument();
    });

    it('does not claim an entry recorded right away counts toward a requirement', async () => {
      mockCreateSubmission.mockResolvedValue(stored('approved'));
      const user = userEvent.setup();
      renderWithRouter(<SubmitTrainingPage />);
      await screen.findByRole('button', { name: 'Submit Training' });
      await fillRequiredFields(user);
      await user.click(screen.getByRole('button', { name: 'Submit Training' }));

      expect(await screen.findByText(/It is on your training record now/)).toBeInTheDocument();
      expect(screen.queryByText(/count toward your requirements now/)).not.toBeInTheDocument();
    });

    it('calls the hours hours, not requirement credit', async () => {
      renderWithRouter(<SubmitTrainingPage />);

      expect(await screen.findByText('4 hours of training')).toBeInTheDocument();
    });
  });

  it('counts a missing certificate number before saying it is ready', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SubmitTrainingPage />);
    await screen.findByRole('button', { name: 'Submit Training' });
    await fillRequiredFields(user);
    expect(screen.getByText('Ready to submit')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'This training earned a certification' }));

    expect(screen.getByText('1 field left')).toBeInTheDocument();
  });

  it('shows the subcategory an entry is filed under', async () => {
    await openEdit(userEvent.setup(), stored('pending_review', { category_id: 'cat-child' }));

    const select = await screen.findByLabelText(/Category/);
    expect(within(select).getByRole('option', { name: 'Airway', selected: true })).toBeInTheDocument();
  });

  it('keeps a training type the list no longer offers', async () => {
    await openEdit(userEvent.setup(), stored('pending_review', { training_type: 'policy_acknowledgment' }));

    expect(await screen.findByLabelText(/Training type/)).toHaveDisplayValue('Policy Acknowledgment');
  });

  it('says so when an entry is longer than the department now takes', async () => {
    mockGetConfig.mockResolvedValue({ ...mockConfig, max_hours_per_submission: 8 });
    await openEdit(userEvent.setup(), stored('pending_review', { hours_completed: 12 }));

    expect(await screen.findByText(/This was filed as 12h/)).toBeInTheDocument();
  });

  it('shows every entry an officer sent back', async () => {
    mockGetMySubmissions.mockResolvedValue([
      stored('revision_requested', { reviewer_notes: 'Add the hours' }),
      stored('revision_requested', { id: 'sub-2', course_name: 'Pump Ops', reviewer_notes: 'Wrong date' }),
    ]);
    renderWithRouter(<SubmitTrainingPage />);

    expect(await screen.findByText(/Add the hours/)).toBeInTheDocument();
    expect(screen.getByText(/Wrong date/)).toBeInTheDocument();
  });

  it('gives the reason a deletion was refused', async () => {
    mockDeleteSubmission.mockRejectedValue({
      response: { status: 400, data: { detail: 'Cannot delete a submission that has been approved or rejected' } },
    });
    mockGetMySubmissions.mockResolvedValue([stored('pending_review')]);
    const user = userEvent.setup();
    renderWithRouter(<SubmitTrainingPage />);
    await user.click(await screen.findByRole('button', { name: 'Delete Wildland S130' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Cannot delete a submission that has been approved or rejected')
    );
  });

  it('gives the reason a file could not be removed', async () => {
    mockDeleteAttachment.mockRejectedValue({
      response: {
        status: 400,
        data: { detail: 'This department requires supporting documents on a submission' },
      },
    });
    const user = userEvent.setup();
    await openEdit(
      user,
      stored('pending_review', { attachments: [{ index: 0, id: 'entry-1', file_name: 'certificate.pdf' }] })
    );
    await user.click(await screen.findByRole('button', { name: 'Remove certificate.pdf' }));
    await user.click(await screen.findByRole('button', { name: 'Remove file' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('This department requires supporting documents on a submission')
    );
  });

  it('asks before typed changes to a filed entry are thrown away', async () => {
    const user = userEvent.setup();
    await openEdit(user, stored('pending_review'));
    await user.type(await screen.findByLabelText(/Instructor/), ' Jr.');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByRole('dialog', { name: /Discard/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText(/Instructor/)).toHaveValue('Capt. Alvarez Jr.');
  });
});
