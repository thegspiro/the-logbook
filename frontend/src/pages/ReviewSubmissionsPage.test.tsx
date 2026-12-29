import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getPendingSubmissions = vi.fn();
const getPendingCount = vi.fn();
const reviewSubmission = vi.fn();
const getConfig = vi.fn();
const updateConfig = vi.fn();
const approveCrewBatch = vi.fn();
const updateRecord = vi.fn();
const getRecords = vi.fn();

vi.mock('../services/api', () => ({
  trainingSubmissionService: {
    getConfig: (...args: unknown[]) => getConfig(...args) as unknown,
    updateConfig: (...args: unknown[]) => updateConfig(...args) as unknown,
    getPendingCount: (...args: unknown[]) => getPendingCount(...args) as unknown,
    getPendingSubmissions: (...args: unknown[]) => getPendingSubmissions(...args) as unknown,
    getAllSubmissions: () => Promise.resolve([]),
    reviewSubmission: (...args: unknown[]) => reviewSubmission(...args) as unknown,
    getAttachmentDownloadUrl: () => '',
    approveCrewBatch: (...args: unknown[]) => approveCrewBatch(...args) as unknown,
  },
  trainingService: {
    updateRecord: (...args: unknown[]) => updateRecord(...args) as unknown,
    getRecords: (...args: unknown[]) => getRecords(...args) as unknown,
  },
  trainingProgramService: {
    getUserEnrollments: () => Promise.resolve([]),
    getPrograms: () => Promise.resolve([]),
  },
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

import ReviewSubmissionsPage from './ReviewSubmissionsPage';
import TrainingAdminPage from './TrainingAdminPage';
import { useAuthStore } from '../stores/authStore';
import { adminHubService } from '../services/adminHubService';
import { attendanceWaiverService } from '../services/attendanceWaiverService';
import type { AdminHubSummary } from '../types/adminHub';

describe('ReviewSubmissionsPage', () => {
  beforeEach(() => {
    getPendingCount.mockReset();
    getPendingCount.mockResolvedValue({ pending_count: 1 });
    getConfig.mockReset();
    getConfig.mockResolvedValue({ require_approval: true, approval_deadline_days: 14, field_config: {} });
    updateConfig.mockReset();
    updateConfig.mockImplementation((updates: Record<string, unknown>) =>
      Promise.resolve({ require_approval: true, approval_deadline_days: 14, field_config: {}, ...updates })
    );
    getPendingSubmissions.mockReset();
    getPendingSubmissions.mockResolvedValue([
      {
        id: 'sub-1',
        organization_id: 'org-1',
        submitted_by: 'user-1',
        submitter_name: 'Jordan Avery',
        course_name: 'Hazmat Awareness Refresher',
        training_type: 'refresher',
        completion_date: '2026-09-27',
        expiration_date: '2028-09-27',
        hours_completed: 4,
        status: 'pending_review',
        submitted_at: '2026-09-29T03:50:00Z',
        updated_at: '2026-09-29T03:50:00Z',
      },
    ]);
  });

  it('leaves its settings out at a shared station, which cannot save them', async () => {
    const before = useAuthStore.getState().user;
    renderWithRouter(<ReviewSubmissionsPage />);
    expect(await screen.findByRole('button', { name: 'Settings' })).toBeInTheDocument();
    act(() =>
      useAuthStore.setState({
        user: { station: { id: 's1', name: 'Bay desk', areas: ['training'] } } as unknown as typeof before,
      })
    );
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
    act(() => useAuthStore.setState({ user: before }));
  });

  it('uses the shared wording for the unfiltered status option', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);

    await user.click(await screen.findByRole('button', { name: 'All Submissions' }));
    expect(screen.getByRole('option', { name: 'All Statuses' })).toBeInTheDocument();
  });

  it('shows calendar dates and names the notes box', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);

    await user.click(await screen.findByRole('button', { name: /Hazmat Awareness Refresher/ }));

    expect(screen.getByText('Sep 27, 2026')).toBeInTheDocument();
    expect(screen.getByText('Sep 27, 2028')).toBeInTheDocument();
    expect(screen.queryByText('2026-09-27')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Notes for the member' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Request Revision' }));
    expect(screen.getByRole('textbox', { name: 'Reason for the member (required)' })).toBeInTheDocument();
  });

  it('clears the Training Admin attention counts after approving the last submission', async () => {
    const summary: AdminHubSummary = {
      moduleKey: 'training',
      generatedAt: '2026-09-29T12:00:00Z',
      timezone: 'UTC',
      metrics: [],
      attention: [
        {
          key: 'pending_submissions',
          title: '1 training submission awaiting approval',
          detail: '',
          actionLabel: 'Review queue',
          href: '/training/admin?page=records&tab=submissions',
          severity: 'critical',
          count: 1,
          oldestAgeDays: null,
        },
      ],
    };
    const summaryRequest = vi.spyOn(adminHubService, 'getSummary').mockResolvedValue(summary);
    const waiverRequest = vi.spyOn(attendanceWaiverService, 'list').mockResolvedValue({
      items: [],
      total: 0,
      skip: 0,
      limit: 1,
    });
    const originalUrl = window.location.href;
    window.history.replaceState({}, '', '/training/admin?page=records&tab=submissions');
    try {
      reviewSubmission.mockImplementationOnce(() => {
        getPendingSubmissions.mockResolvedValue([]);
        getPendingCount.mockResolvedValue({ pending_count: 0 });
        summaryRequest.mockResolvedValue({ ...summary, attention: [] });
        return Promise.resolve();
      });
      const user = userEvent.setup();
      renderWithRouter(<TrainingAdminPage />);

      await user.click(await screen.findByRole('button', { name: '1 needs attention' }));
      expect(screen.getByText('1 training submission awaiting approval')).toBeInTheDocument();
      const submissionsTab = screen.getByRole('tab', { name: /Submissions to Review/ });
      expect(submissionsTab).toHaveTextContent('1 need attention');
      expect(await screen.findByText('1 pending')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Hazmat Awareness Refresher/ }));
      await user.click(screen.getByRole('button', { name: 'Confirm Approval' }));

      expect(await screen.findByText('No submissions waiting for review.')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.queryByText('1 pending')).not.toBeInTheDocument();
        expect(screen.queryByText('1 training submission awaiting approval')).not.toBeInTheDocument();
        expect(submissionsTab).not.toHaveTextContent('need attention');
      });
    } finally {
      summaryRequest.mockRestore();
      waiverRequest.mockRestore();
      window.history.replaceState({}, '', originalUrl);
    }
  });

  // App review B18 pass 7: a failed load left the list empty, and the queue
  // read "All caught up!" while members' entries were waiting.
  it('says the queue could not be loaded instead of that it is empty', async () => {
    getPendingSubmissions.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/);
    expect(screen.queryByText('All caught up!')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Hazmat Awareness Refresher/ })).toBeInTheDocument();
  });

  describe('crew-recorded training', () => {
    const crewEntry = (id: string, name: string) => ({
      id,
      organization_id: 'org-1',
      submitted_by: `user-${id}`,
      submitter_name: name,
      recorded_by: 'officer-1',
      recorder_name: 'Lee Crew',
      crew_batch_id: 'batch-1',
      course_name: 'Hose Advancement Drill',
      training_type: 'skills_practice',
      completion_date: '2026-10-11',
      hours_completed: 0.75,
      status: 'pending_review',
      submitted_at: '2026-10-11T18:00:00Z',
      updated_at: '2026-10-11T18:00:00Z',
    });

    beforeEach(() => {
      getPendingSubmissions.mockReset();
      getPendingSubmissions.mockResolvedValue([crewEntry('a', 'Ana Crew'), crewEntry('b', 'Ben Crew')]);
      approveCrewBatch.mockReset();
      approveCrewBatch.mockResolvedValue({ approved: 2, skipped: [] });
    });

    it('groups the crew under one heading and approves it in one action', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ReviewSubmissionsPage />);

      const group = await screen.findByRole('region', { name: 'Crew training: Hose Advancement Drill' });
      expect(group).toHaveTextContent('Recorded by Lee Crew');
      expect(group).toHaveTextContent('2 members');

      await user.click(screen.getByRole('button', { name: 'Approve all 2' }));
      expect(approveCrewBatch).toHaveBeenCalledWith('batch-1');
    });

    it('lets the reviewer open one member, but not send it back to them', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ReviewSubmissionsPage />);

      await user.click(await screen.findByRole('button', { name: /Ana Crew/ }));

      expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Request Revision' })).not.toBeInTheDocument();
    });
  });

  // A failed settings load left the Settings view blank, with only a toast to
  // say why and no way to try again.
  it('says the settings could not be loaded, and loads them on Try again', async () => {
    getConfig.mockRejectedValue(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);

    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    expect(await screen.findByText(/settings could not be loaded/i)).toBeInTheDocument();

    getConfig.mockResolvedValue({ require_approval: true, approval_deadline_days: 14, field_config: {} });
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Approval Settings')).toBeInTheDocument();
  });

  // Try again left the failure on screen until the answer came back, so the
  // retry looked like it had done nothing.
  it('shows the settings loading again while Try again is in flight', async () => {
    getConfig.mockRejectedValue(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    expect(await screen.findByText(/settings could not be loaded/i)).toBeInTheDocument();

    getConfig.mockReturnValue(new Promise(() => undefined));
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Loading settings...')).toBeInTheDocument();
    expect(screen.queryByText(/settings could not be loaded/i)).not.toBeInTheDocument();
  });

  describe('field labels', () => {
    beforeEach(() => {
      getConfig.mockReset();
      getConfig.mockResolvedValue({
        require_approval: true,
        approval_deadline_days: 14,
        field_config: { instructor: { visible: true, required: false, label: 'Instructor' } },
      });
    });

    it('stops a label at the length the server accepts', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ReviewSubmissionsPage />);
      await user.click(await screen.findByRole('button', { name: 'Settings' }));
      const label = await screen.findByLabelText('Label shown for instructor');

      await user.clear(label);
      await user.click(label);
      await user.paste('x'.repeat(300));
      await user.click(screen.getByRole('button', { name: /Save Configuration/ }));

      const saved = updateConfig.mock.calls[0]?.[0] as { field_config?: Record<string, { label: string }> };
      expect(saved.field_config?.instructor?.label).toBe('x'.repeat(255));
    });
  });

  describe('certificate file retention', () => {
    const openSettings = async () => {
      const user = userEvent.setup();
      renderWithRouter(<ReviewSubmissionsPage />);
      await user.click(await screen.findByRole('button', { name: 'Settings' }));
      return { user, input: await screen.findByLabelText('Delete certificate files after (days)') };
    };

    it('keeps files indefinitely unless a period is entered', async () => {
      const { user } = await openSettings();

      await user.click(screen.getByRole('button', { name: /Save Configuration/ }));

      expect(updateConfig).toHaveBeenCalledWith(expect.objectContaining({ attachment_retention_days: null }));
    });

    it('saves the period a department sets', async () => {
      const { user, input } = await openSettings();

      await user.type(input, '730');
      await user.click(screen.getByRole('button', { name: /Save Configuration/ }));

      expect(updateConfig).toHaveBeenCalledWith(expect.objectContaining({ attachment_retention_days: 730 }));
    });

    it('refuses a period under the floor before it reaches the server', async () => {
      const { user, input } = await openSettings();

      await user.type(input, '30');

      expect(screen.getByRole('alert')).toHaveTextContent('at least 90 days');
      expect(screen.getByRole('button', { name: /Save Configuration/ })).toBeDisabled();
    });
  });

  describe('editing the record of an approved submission', () => {
    beforeEach(() => {
      updateRecord.mockReset();
      updateRecord.mockResolvedValue({});
      // The record as stored, unchanged since approval.
      getRecords.mockReset();
      getRecords.mockResolvedValue([
        {
          id: 'rec-1',
          organization_id: 'org-1',
          user_id: 'user-1',
          course_name: 'EMT Recertification',
          training_type: 'certification',
          completion_date: '2026-09-27',
          expiration_date: '2028-09-27',
          certification_number: 'EMT-12345',
          issuing_agency: 'NREMT',
          instructor: 'Capt. Reyes',
          hours_completed: 24,
          status: 'completed',
          created_at: '2026-09-29T03:50:00Z',
          updated_at: '2026-09-29T03:50:00Z',
        },
      ]);
      getPendingSubmissions.mockReset();
      getPendingSubmissions.mockResolvedValue([
        {
          id: 'sub-2',
          organization_id: 'org-1',
          submitted_by: 'user-1',
          submitter_name: 'Jordan Avery',
          course_name: 'EMT Recertification',
          training_type: 'certification',
          completion_date: '2026-09-27',
          expiration_date: '2028-09-27',
          certification_number: 'EMT-12345',
          issuing_agency: 'NREMT',
          instructor: 'Capt. Reyes',
          hours_completed: 24,
          status: 'approved',
          training_record_id: 'rec-1',
          submitted_at: '2026-09-29T03:50:00Z',
          updated_at: '2026-09-29T03:50:00Z',
        },
      ]);
    });

    it('sends a cleared field as null so the old value is removed', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ReviewSubmissionsPage />);

      await user.click(await screen.findByRole('button', { name: /EMT Recertification/ }));
      await user.click(screen.getByRole('button', { name: 'Edit Training Record' }));
      for (const value of ['EMT-12345', 'NREMT', '2028-09-27', 'Capt. Reyes']) {
        await user.clear(await screen.findByDisplayValue(value));
      }
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));

      expect(updateRecord).toHaveBeenCalledWith('rec-1', {
        certification_number: null,
        issuing_agency: null,
        expiration_date: null,
        instructor: null,
      });
    });
  });
});
