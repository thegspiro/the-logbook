import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router';

const mockGetApplicationStatus = vi.fn();
const mockWithdrawApplication = vi.fn();
const mockUploadDocument = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('../services/api', () => ({
  publicStatusService: {
    getApplicationStatus: (...args: unknown[]) => mockGetApplicationStatus(...args) as unknown,
    withdrawApplication: (...args: unknown[]) => mockWithdrawApplication(...args) as unknown,
    uploadDocument: (...args: unknown[]) => mockUploadDocument(...args) as unknown,
    nextMeetingCalendarUrl: (token: string) => `/api/public/v1/application-status/${token}/next-meeting.ics`,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => mockToastSuccess(...args) as unknown,
    error: (...args: unknown[]) => mockToastError(...args) as unknown,
  },
}));

vi.mock('../../../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

import { ApplicationStatusPage } from './ApplicationStatusPage';

const baseStatus = {
  first_name: 'Jane',
  last_name: 'Doe',
  status: 'active',
  current_stage_name: 'Interview',
  pipeline_name: 'Recruit',
  total_stages: 3,
  stage_timeline: [],
  applied_at: '2026-01-01T00:00:00Z',
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/status/tok123']}>
      <Routes>
        <Route path="/status/:token" element={<ApplicationStatusPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('ApplicationStatusPage current-stage action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a Cal.com scheduling link when provided', async () => {
    mockGetApplicationStatus.mockResolvedValue({
      ...baseStatus,
      current_stage_action: {
        type: 'calcom_scheduling',
        label: 'Schedule Your Meeting',
        url: 'https://cal.com/dept/interview',
        message: 'Pick a time that works for you.',
      },
    });

    renderPage();

    const link = await screen.findByRole('link', { name: /Schedule/i });
    expect(link).toHaveAttribute('href', 'https://cal.com/dept/interview');
    expect(screen.getByText('Schedule Your Meeting')).toBeInTheDocument();
  });

  it('does not render an unsafe (non-http) booking URL as a link', async () => {
    mockGetApplicationStatus.mockResolvedValue({
      ...baseStatus,
      current_stage_action: {
        type: 'calcom_scheduling',
        label: 'Schedule Your Meeting',
        url: 'javascript:alert(1)',
      },
    });

    renderPage();

    expect(await screen.findByText('Schedule Your Meeting')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Schedule/i })).not.toBeInTheDocument();
  });

  it('renders the Documenso e-signature note (no link)', async () => {
    mockGetApplicationStatus.mockResolvedValue({
      ...baseStatus,
      current_stage_action: {
        type: 'documenso_signature',
        label: 'Documents Sent for Signature',
        message: 'Watch your email for a signing request.',
      },
    });

    renderPage();

    expect(await screen.findByText('Documents Sent for Signature')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('opens the applicant’s follow-up form from its card', async () => {
    const token = 'a'.repeat(43);
    mockGetApplicationStatus.mockResolvedValue({
      ...baseStatus,
      current_stage_action: {
        type: 'follow_up_form',
        label: 'Complete your form: Background Questionnaire',
        url: `https://logbook.example.org/application-form/${token}`,
        message: 'The department needs a few more details from you.',
      },
    });

    renderPage();

    const link = await screen.findByRole('link', { name: /Open the form/i });
    // Followed in-app by path, whatever host FRONTEND_URL names.
    expect(link).toHaveAttribute('href', `/application-form/${token}`);
    expect(screen.getByText('Complete your form: Background Questionnaire')).toBeInTheDocument();
  });

  it('offers no button for a follow-up link that is not a form link', async () => {
    mockGetApplicationStatus.mockResolvedValue({
      ...baseStatus,
      current_stage_action: {
        type: 'follow_up_form',
        label: 'Complete your form: Background Questionnaire',
        url: 'https://evil.example.com/login',
      },
    });

    renderPage();

    expect(await screen.findByText('Complete your form: Background Questionnaire')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Open the form/i })).not.toBeInTheDocument();
  });

  it('renders no action card when none is present', async () => {
    mockGetApplicationStatus.mockResolvedValue({ ...baseStatus });

    renderPage();

    await screen.findByText('Application Status');
    expect(screen.queryByText('Documents Sent for Signature')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Schedule/i })).not.toBeInTheDocument();
  });
});

describe('ApplicationStatusPage next meeting', () => {
  const meeting = {
    stage_name: 'Interest Meeting',
    title: 'Prospective Members Interest Meeting',
    // 00:00 UTC on Nov 10 is 7:00 PM Eastern on Nov 9.
    start_datetime: '2026-11-10T00:00:00+00:00',
    end_datetime: '2026-11-10T01:00:00+00:00',
    timezone: 'America/New_York',
    location_name: 'Station 6',
    location_address: '1 Main St, Falls Church, VA 22046',
  };

  beforeEach(() => {
    mockGetApplicationStatus.mockReset();
    mockGetApplicationStatus.mockResolvedValue({ ...baseStatus, next_meeting: meeting });
  });

  it('names the meeting in the department timezone, with where it is', async () => {
    renderPage();

    expect(await screen.findByText('Prospective Members Interest Meeting')).toBeInTheDocument();
    expect(screen.getByText(/Your next step: Interest Meeting/)).toBeInTheDocument();
    expect(screen.getByText(/Monday, November 9, 2026 at 7:00 PM EST/)).toBeInTheDocument();
    expect(screen.getByText('Station 6 — 1 Main St, Falls Church, VA 22046')).toBeInTheDocument();
  });

  it('offers the calendar file and directions to the location', async () => {
    renderPage();

    const calendar = await screen.findByRole('link', { name: /Add to calendar/i });
    expect(calendar).toHaveAttribute('href', '/api/public/v1/application-status/tok123/next-meeting.ics');
    const directions = screen.getByRole('link', { name: /Get directions/i });
    expect(directions).toHaveAttribute(
      'href',
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        'Station 6, 1 Main St, Falls Church, VA 22046'
      )}`
    );
  });

  it('offers no directions when the meeting has no location', async () => {
    mockGetApplicationStatus.mockResolvedValue({
      ...baseStatus,
      next_meeting: { ...meeting, location_name: null, location_address: null },
    });

    renderPage();

    expect(await screen.findByRole('link', { name: /Add to calendar/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Get directions/i })).not.toBeInTheDocument();
  });

  it('shows no meeting card when the backend names none', async () => {
    mockGetApplicationStatus.mockResolvedValue({ ...baseStatus, next_meeting: null });

    renderPage();

    expect(await screen.findByText('Jane Doe', { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/Your next step/)).not.toBeInTheDocument();
  });
});

describe('ApplicationStatusPage progress count', () => {
  beforeEach(() => {
    mockGetApplicationStatus.mockReset();
  });

  it('shows completed out of total when the department shows upcoming stages', async () => {
    mockGetApplicationStatus.mockResolvedValue({
      ...baseStatus,
      total_stages: 3,
      stage_timeline: [{ stage_name: 'Interest Form', status: 'completed', completed_at: '2026-01-02T00:00:00Z' }],
    });

    renderPage();

    expect(await screen.findByText('1 / 3')).toBeInTheDocument();
  });

  it('shows only the completed count when upcoming stages are hidden', async () => {
    mockGetApplicationStatus.mockResolvedValue({
      ...baseStatus,
      total_stages: null,
      stage_timeline: [{ stage_name: 'Interest Form', status: 'completed', completed_at: '2026-01-02T00:00:00Z' }],
    });

    renderPage();

    expect(await screen.findByText('1 completed')).toBeInTheDocument();
    expect(screen.queryByText(/\/ /)).not.toBeInTheDocument();
  });
});

describe('ApplicationStatusPage withdraw application', () => {
  beforeEach(() => {
    mockGetApplicationStatus.mockReset();
    mockWithdrawApplication.mockReset();
    mockToastSuccess.mockReset();
    mockToastError.mockReset();
  });

  it('offers no withdraw button when the backend does not allow it', async () => {
    mockGetApplicationStatus.mockResolvedValue({ ...baseStatus, status: 'approved', can_withdraw: false });

    renderPage();

    await screen.findByText('Application Status');
    expect(screen.queryByRole('button', { name: /Withdraw Application/i })).not.toBeInTheDocument();
  });

  it('withdraws after confirmation and shows the refreshed status', async () => {
    const user = userEvent.setup();
    mockGetApplicationStatus
      .mockResolvedValueOnce({ ...baseStatus, can_withdraw: true })
      .mockResolvedValueOnce({ ...baseStatus, status: 'withdrawn', can_withdraw: false });
    mockWithdrawApplication.mockResolvedValue({ status: 'withdrawn', message: 'ok' });

    renderPage();

    await user.click(await screen.findByRole('button', { name: /Withdraw Application/i }));
    expect(screen.getByText('Withdraw your application?')).toBeInTheDocument();
    // Exact: PromptDialog appends "(optional)" itself; the label once said it
    // too, and the applicant read "Reason (optional) (optional)".
    await user.type(screen.getByLabelText('Reason (optional)'), 'Moving away');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Withdraw Application/i }));

    await waitFor(() => expect(mockWithdrawApplication).toHaveBeenCalledWith('tok123', 'Moving away'));
    expect(await screen.findByText('Withdrawn')).toBeInTheDocument();
    expect(mockToastSuccess).toHaveBeenCalledWith('Your application has been withdrawn.');
    expect(screen.queryByRole('button', { name: /Withdraw Application/i })).not.toBeInTheDocument();
  });

  it('does nothing when the applicant keeps their application', async () => {
    const user = userEvent.setup();
    mockGetApplicationStatus.mockResolvedValue({ ...baseStatus, can_withdraw: true });

    renderPage();

    await user.click(await screen.findByRole('button', { name: /Withdraw Application/i }));
    await user.click(screen.getByRole('button', { name: /Keep My Application/i }));

    expect(mockWithdrawApplication).not.toHaveBeenCalled();
    expect(screen.getByText('In Progress')).toBeInTheDocument();
  });

  it('does not call a withdrawal refused when only the re-read afterwards fails', async () => {
    const user = userEvent.setup();
    mockGetApplicationStatus.mockResolvedValueOnce({ ...baseStatus, can_withdraw: true });
    mockGetApplicationStatus.mockRejectedValueOnce(
      Object.assign(new Error('Request failed'), { response: { status: 503, data: {} } })
    );
    mockWithdrawApplication.mockResolvedValue({ status: 'withdrawn', message: 'ok' });

    renderPage();
    await user.click(await screen.findByRole('button', { name: /Withdraw Application/i }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Withdraw Application/i }));

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Your application has been withdrawn.'));
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('reports a failed withdrawal and keeps the application shown as open', async () => {
    const user = userEvent.setup();
    mockGetApplicationStatus.mockResolvedValue({ ...baseStatus, can_withdraw: true });
    mockWithdrawApplication.mockRejectedValue(new Error('This application is no longer open'));

    renderPage();

    await user.click(await screen.findByRole('button', { name: /Withdraw Application/i }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Withdraw Application/i }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('This application is no longer open'));
    expect(screen.getByText('In Progress')).toBeInTheDocument();
  });
});

describe('ApplicationStatusPage when the status cannot be read', () => {
  beforeEach(() => {
    mockGetApplicationStatus.mockReset();
  });

  const httpError = (status: number) => Object.assign(new Error('Request failed'), { response: { status, data: {} } });

  it('says the application was not found when the server does not know the link', async () => {
    mockGetApplicationStatus.mockRejectedValue(httpError(404));

    renderPage();

    expect(await screen.findByRole('heading', { name: 'Application Not Found' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  // An outage read "Application not found", telling an applicant whose
  // application is open that it no longer exists (workflow review W17-2).
  it('says the status is unavailable, not missing, when the server fails, and retries', async () => {
    const user = userEvent.setup();
    mockGetApplicationStatus.mockRejectedValueOnce(httpError(503)).mockResolvedValueOnce(baseStatus);

    renderPage();

    expect(await screen.findByRole('heading', { name: 'Status Unavailable' })).toBeInTheDocument();
    expect(screen.queryByText(/not found/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Interview')).toBeInTheDocument();
    expect(mockGetApplicationStatus).toHaveBeenCalledTimes(2);
  });

  it('treats a dropped connection as unavailable', async () => {
    mockGetApplicationStatus.mockRejectedValue(new Error('Network Error'));

    renderPage();

    expect(await screen.findByRole('heading', { name: 'Status Unavailable' })).toBeInTheDocument();
  });
});

describe('ApplicationStatusPage document uploads', () => {
  const asking = (received: boolean) => ({
    ...baseStatus,
    current_stage_action: {
      type: 'document_upload',
      stage_id: 'stage-1',
      label: 'Upload Your Documents',
      documents: [
        { name: 'Photo ID', received },
        { name: 'Driver License', received: false },
      ],
    },
  });
  const photo = new File(['%PDF-1.4'], 'id.pdf', { type: 'application/pdf' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetApplicationStatus.mockReset();
    mockGetApplicationStatus.mockResolvedValue(asking(false));
    mockUploadDocument.mockReset();
    mockUploadDocument.mockResolvedValue({ status: 'received', message: 'The department has your Photo ID.' });
  });

  it('sends the file as the document whose button was pressed, then shows it received', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Upload your Photo ID' }));
    mockGetApplicationStatus.mockResolvedValue(asking(true));

    await user.upload(screen.getByLabelText('Choose a document to upload'), photo);

    expect(mockUploadDocument).toHaveBeenCalledWith('tok123', 'stage-1', 'Photo ID', photo);
    expect(await screen.findByText('Received')).toBeInTheDocument();
    expect(mockToastSuccess).toHaveBeenCalledWith('The department has your Photo ID.');
    expect(screen.queryByRole('button', { name: 'Upload your Photo ID' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload your Driver License' })).toBeEnabled();
  });

  it('refuses a file over the limit without sending it', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Upload your Photo ID' }));
    const large = new File(['x'], 'scan.pdf', { type: 'application/pdf' });
    Object.defineProperty(large, 'size', { value: 20 * 1024 * 1024 + 1 });

    await user.upload(screen.getByLabelText('Choose a document to upload'), large);

    expect(mockUploadDocument).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith('scan.pdf is too large. Files can be up to 20 MB.');
  });

  it('says why a file was refused and leaves the button ready to try again', async () => {
    const user = userEvent.setup();
    mockUploadDocument.mockRejectedValue(new Error('File type not allowed.'));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Upload your Photo ID' }));

    await user.upload(screen.getByLabelText('Choose a document to upload'), photo);

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('File type not allowed.'));
    expect(screen.getByRole('button', { name: 'Upload your Photo ID' })).toBeEnabled();
  });
});
