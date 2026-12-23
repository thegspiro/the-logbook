/**
 * App review B18 pass 8: the record editor, the pipeline picker and the
 * override fields on the submission review queue.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getPendingSubmissions = vi.fn();
const getRecords = vi.fn();
const updateRecord = vi.fn();
const reviewSubmission = vi.fn();
const getUserEnrollments = vi.fn();
const getPrograms = vi.fn();
const getEnrollmentProgress = vi.fn();
const applyTrainingRecord = vi.fn();

vi.mock('../services/api', () => ({
  trainingSubmissionService: {
    getConfig: () => Promise.resolve({ require_approval: true, approval_deadline_days: 14, field_config: {} }),
    updateConfig: vi.fn(),
    getPendingCount: () => Promise.resolve({ pending_count: 1 }),
    getPendingSubmissions: (...args: unknown[]) => getPendingSubmissions(...args) as unknown,
    getAttachmentDownloadUrl: () => '',
    approveCrewBatch: vi.fn(),
    reviewSubmission: (...args: unknown[]) => reviewSubmission(...args) as unknown,
  },
  trainingService: {
    getRecords: (...args: unknown[]) => getRecords(...args) as unknown,
    updateRecord: (...args: unknown[]) => updateRecord(...args) as unknown,
  },
  trainingProgramService: {
    getUserEnrollments: (...args: unknown[]) => getUserEnrollments(...args) as unknown,
    getPrograms: (...args: unknown[]) => getPrograms(...args) as unknown,
    getEnrollmentProgress: (...args: unknown[]) => getEnrollmentProgress(...args) as unknown,
    applyTrainingRecord: (...args: unknown[]) => applyTrainingRecord(...args) as unknown,
  },
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

import ReviewSubmissionsPage from './ReviewSubmissionsPage';

const submission = (overrides: Record<string, unknown> = {}) => ({
  id: 'sub-1',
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
  status: 'pending_review',
  submitted_at: '2026-09-29T03:50:00Z',
  updated_at: '2026-09-29T03:50:00Z',
  ...overrides,
});

// The record as it stands after an officer corrected it elsewhere (the
// member's history page): hours and agency differ from what was submitted.
const correctedRecord = {
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'user-1',
  course_name: 'EMT Recertification',
  training_type: 'certification',
  completion_date: '2026-09-27',
  expiration_date: '2028-09-27',
  certification_number: 'EMT-12345',
  issuing_agency: 'State EMS Office',
  instructor: 'Capt. Reyes',
  hours_completed: 20,
  status: 'completed',
  created_at: '2026-09-29T03:50:00Z',
  updated_at: '2026-10-02T03:50:00Z',
};

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe('ReviewSubmissionsPage — record editor', () => {
  beforeEach(() => {
    getPendingSubmissions.mockReset();
    getPendingSubmissions.mockResolvedValue([submission({ status: 'approved', training_record_id: 'rec-1' })]);
    getRecords.mockReset();
    getRecords.mockResolvedValue([correctedRecord]);
    updateRecord.mockReset();
    updateRecord.mockResolvedValue({});
    getUserEnrollments.mockReset();
    getUserEnrollments.mockResolvedValue([]);
    getPrograms.mockReset();
    getPrograms.mockResolvedValue([]);
  });

  const openEditor = async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);
    await user.click(await screen.findByRole('button', { name: /EMT Recertification/ }));
    await user.click(screen.getByRole('button', { name: 'Edit Training Record' }));
    return user;
  };

  it('fills from the record as it stands, not from the submission', async () => {
    await openEditor();

    expect(await screen.findByLabelText('Hours Completed')).toHaveValue(20);
    expect(screen.getByLabelText('Issuing Agency')).toHaveValue('State EMS Office');
    expect(getRecords).toHaveBeenCalledWith({ user_id: 'user-1' });
  });

  it('starts the pipeline choice again once a requirement is applied', async () => {
    applyTrainingRecord.mockReset();
    applyTrainingRecord.mockResolvedValue({});
    getUserEnrollments.mockResolvedValue([{ id: 'enr-a', program_id: 'prog-a', user_id: 'user-1', status: 'active' }]);
    getPrograms.mockResolvedValue([{ id: 'prog-a', name: 'Driver Operator' }]);
    getEnrollmentProgress.mockReset();
    getEnrollmentProgress.mockResolvedValue({
      requirement_progress: [{ id: 'rp-a', requirement_id: 'req-a', requirement: { name: 'Pump operations' } }],
    });
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);
    await user.click(await screen.findByRole('button', { name: /EMT Recertification/ }));
    await user.selectOptions(await screen.findByLabelText('Program'), 'enr-a');
    await screen.findByRole('option', { name: 'Pump operations' });
    await user.selectOptions(screen.getByLabelText('Requirement'), 'req-a');

    await user.click(screen.getByRole('button', { name: 'Apply to requirement' }));

    await waitFor(() => expect(applyTrainingRecord).toHaveBeenCalledWith('rec-1', 'prog-a', 'req-a'));
    await waitFor(() => expect(screen.getByLabelText('Program')).toHaveValue(''));
  });

  it('sends only what the officer changed against the record', async () => {
    const user = await openEditor();

    await user.clear(await screen.findByLabelText('Instructor'));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(updateRecord).toHaveBeenCalledWith('rec-1', { instructor: null });
  });

  it('does not save an emptied hours box as zero hours', async () => {
    const user = await openEditor();

    await user.clear(await screen.findByLabelText('Hours Completed'));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(updateRecord).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/enter the hours/i);
  });

  // Devin review 4817788459: a blank hours box held back every other
  // correction. Under the single-save rule the rest saves, the stored hours
  // (and the credit hours derived from them) are kept, and the box stays
  // flagged with the editor open.
  it('saves the other corrections when the hours box is blank, and keeps it flagged', async () => {
    // What the server answers: the stored record with the correction applied.
    updateRecord.mockResolvedValueOnce({ ...correctedRecord, instructor: 'Casey' });
    const user = await openEditor();

    await user.clear(await screen.findByLabelText('Hours Completed'));
    const instructor = screen.getByLabelText('Instructor');
    await user.clear(instructor);
    await user.type(instructor, 'Casey');
    // A reload of the queue, if the save set one off, stays in flight: it
    // swaps the list for a spinner, which would close the editor and drop
    // the flag before the officer could fix the hours.
    getPendingSubmissions.mockReturnValue(deferred<unknown[]>().promise);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(updateRecord).toHaveBeenCalledTimes(1));
    expect(updateRecord).toHaveBeenCalledWith('rec-1', { instructor: 'Casey' });
    await screen.findByLabelText('Instructor');
    const hours = screen.getByLabelText('Hours Completed');
    expect(hours).toHaveAttribute('aria-invalid', 'true');
    expect(hours).toHaveAccessibleDescription(/enter the hours/i);
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeInTheDocument();
  });

  // Devin review 4818802470: after a save that left the hours out, the next
  // save measured against the record as it was before, so putting a saved
  // field back to its old value sent nothing and the first save's value stuck.
  it('measures the next save against what the partial save stored', async () => {
    updateRecord.mockResolvedValueOnce({ ...correctedRecord, instructor: 'Casey' });
    const user = await openEditor();

    const hours = await screen.findByLabelText('Hours Completed');
    await user.clear(hours);
    const instructor = screen.getByLabelText('Instructor');
    await user.clear(instructor);
    await user.type(instructor, 'Casey');
    getPendingSubmissions.mockReturnValue(deferred<unknown[]>().promise);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(updateRecord).toHaveBeenCalledTimes(1));

    await user.type(screen.getByLabelText('Hours Completed'), '20');
    await user.clear(screen.getByLabelText('Instructor'));
    await user.type(screen.getByLabelText('Instructor'), 'Capt. Reyes');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(updateRecord).toHaveBeenCalledTimes(2));
    expect(updateRecord).toHaveBeenNthCalledWith(2, 'rec-1', { instructor: 'Capt. Reyes' });
  });

  // Devin review 4818820815: a partial save's response can carry another
  // officer's correction. Adopting it only as the baseline left the box
  // showing the old value, and the next save sent that back as an edit.
  it('takes up a correction the partial save returned into a box the officer left alone', async () => {
    updateRecord.mockResolvedValueOnce({ ...correctedRecord, course_name: 'EMT Refresher', instructor: 'Casey' });
    const user = await openEditor();

    await user.clear(await screen.findByLabelText('Hours Completed'));
    const instructor = screen.getByLabelText('Instructor');
    await user.clear(instructor);
    await user.type(instructor, 'Casey');
    getPendingSubmissions.mockReturnValue(deferred<unknown[]>().promise);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(updateRecord).toHaveBeenCalledTimes(1));

    expect(screen.getByLabelText('Course Name')).toHaveValue('EMT Refresher');
    expect(screen.getByLabelText('Hours Completed')).toHaveValue(null);
    expect(screen.getByLabelText('Hours Completed')).toHaveAttribute('aria-invalid', 'true');

    await user.type(screen.getByLabelText('Hours Completed'), '20');
    const agency = screen.getByLabelText('Issuing Agency');
    await user.clear(agency);
    await user.type(agency, 'NREMT');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(updateRecord).toHaveBeenCalledTimes(2));
    expect(updateRecord).toHaveBeenNthCalledWith(2, 'rec-1', { issuing_agency: 'NREMT' });
  });
});

describe('ReviewSubmissionsPage — reviewing a pending submission', () => {
  beforeEach(() => {
    getPendingSubmissions.mockReset();
    getPendingSubmissions.mockResolvedValue([submission()]);
    reviewSubmission.mockReset();
    reviewSubmission.mockResolvedValue({});
    getUserEnrollments.mockReset();
    getUserEnrollments.mockResolvedValue([
      { id: 'enr-a', program_id: 'prog-a', user_id: 'user-1', status: 'active' },
      { id: 'enr-b', program_id: 'prog-b', user_id: 'user-1', status: 'active' },
    ]);
    getPrograms.mockReset();
    getPrograms.mockResolvedValue([
      { id: 'prog-a', name: 'Driver Operator' },
      { id: 'prog-b', name: 'Interior Firefighter' },
    ]);
    getEnrollmentProgress.mockReset();
  });

  const openSubmission = async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);
    await user.click(await screen.findByRole('button', { name: /EMT Recertification/ }));
    return user;
  };

  it('names the override fields by their labels', async () => {
    const user = await openSubmission();
    await user.click(screen.getByRole('button', { name: /Override values before approving/ }));

    expect(screen.getByLabelText('Hours')).toBeInTheDocument();
    expect(screen.getByLabelText('Training Type')).toBeInTheDocument();
  });

  it('does not send zero override hours, which the server refuses', async () => {
    const user = await openSubmission();
    await user.click(screen.getByRole('button', { name: /Override values before approving/ }));

    await user.type(screen.getByLabelText('Hours'), '0');

    expect(screen.getByRole('alert')).toHaveTextContent(/more than 0/i);
    expect(screen.getByRole('button', { name: 'Confirm Approval' })).toBeDisabled();
  });

  it('lists the requirements of the program chosen last, whatever order the answers arrive in', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    getEnrollmentProgress.mockImplementation((id: string) => (id === 'enr-a' ? first.promise : second.promise));

    const user = await openSubmission();
    await user.click(screen.getByRole('checkbox', { name: /Apply this training toward a pipeline requirement/ }));
    const program = await screen.findByLabelText('Program');

    await user.selectOptions(program, 'enr-a');
    await user.selectOptions(program, 'enr-b');

    second.resolve({
      requirement_progress: [{ id: 'rp-b', requirement_id: 'req-b', requirement: { name: 'Interior live burn' } }],
    });
    expect(await screen.findByRole('option', { name: 'Interior live burn' })).toBeInTheDocument();

    first.resolve({
      requirement_progress: [{ id: 'rp-a', requirement_id: 'req-a', requirement: { name: 'Pump operations' } }],
    });
    await waitFor(() => expect(getEnrollmentProgress).toHaveBeenCalledTimes(2));
    // Let the older answer settle before checking it did not land.
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.queryByRole('option', { name: 'Pump operations' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Interior live burn' })).toBeInTheDocument();
    expect(screen.getByLabelText('Requirement')).toBeInTheDocument();
  });

  it("says the member's programs could not be loaded instead of that there are none", async () => {
    getUserEnrollments.mockReset();
    getUserEnrollments.mockRejectedValue(new Error('Server error'));
    const user = await openSubmission();

    await user.click(screen.getByRole('checkbox', { name: /Apply this training toward a pipeline requirement/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/programs could not be loaded/i);
    expect(screen.queryByText(/isn.t enrolled in any active training program/)).not.toBeInTheDocument();

    getUserEnrollments.mockReset();
    getUserEnrollments.mockResolvedValue([]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/isn.t enrolled in any active training program/)).toBeInTheDocument();
  });

  it("says a program's requirements could not be loaded, and loads them on Try again", async () => {
    getEnrollmentProgress.mockRejectedValueOnce(new Error('Server error'));
    getEnrollmentProgress.mockResolvedValue({
      requirement_progress: [{ id: 'rp-a', requirement_id: 'req-a', requirement: { name: 'Pump operations' } }],
    });
    const user = await openSubmission();
    await user.click(screen.getByRole('checkbox', { name: /Apply this training toward a pipeline requirement/ }));
    await user.selectOptions(await screen.findByLabelText('Program'), 'enr-a');

    expect(await screen.findByText(/requirements could not be loaded/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('option', { name: 'Pump operations' })).toBeInTheDocument();
    expect(screen.queryByText(/requirements could not be loaded/i)).not.toBeInTheDocument();
  });
});
