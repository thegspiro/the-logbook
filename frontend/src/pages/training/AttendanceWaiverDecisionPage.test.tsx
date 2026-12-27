import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '../../contexts/ConfirmContext';
import type { AttendanceWaiverRequest } from '../../types/attendanceWaiver';

const mockGet = vi.fn();
const mockApprove = vi.fn();
const mockDeny = vi.fn();
const mockOverride = vi.fn();
const mockWithdraw = vi.fn();
vi.mock('../../services/attendanceWaiverService', () => ({
  attendanceWaiverService: {
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    approve: (...args: unknown[]) => mockApprove(...args) as unknown,
    deny: (...args: unknown[]) => mockDeny(...args) as unknown,
    override: (...args: unknown[]) => mockOverride(...args) as unknown,
    withdraw: (...args: unknown[]) => mockWithdraw(...args) as unknown,
  },
}));

const mockDownload = vi.fn();
const mockRemove = vi.fn();
vi.mock('../../services/waiverAttachmentService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/waiverAttachmentService')>();
  return {
    ...actual,
    waiverAttachmentService: {
      downloadAttachment: (...args: unknown[]) => mockDownload(...args) as unknown,
      addAttachments: vi.fn(),
      removeAttachment: (...args: unknown[]) => mockRemove(...args) as unknown,
    },
  };
});

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import AttendanceWaiverDecisionPage from './AttendanceWaiverDecisionPage';

const request = (over: Partial<AttendanceWaiverRequest> = {}): AttendanceWaiverRequest => ({
  id: 'req-1',
  workflow: 'training_session',
  user_id: 'user-1',
  member_name: 'Pat Doe',
  event_id: 'evt-1',
  event_title: 'Ladder Drill',
  event_start: '2026-11-20T23:00:00Z',
  session_date: '2026-11-20',
  status: 'pending',
  category: 'Illness',
  reason: 'Flu',
  submitted_at: '2026-11-11T15:00:00Z',
  decided_at: null,
  decided_by: null,
  decided_by_name: null,
  chief_override: false,
  info_requested_at: null,
  reconfirm_requested_at: null,
  can_respond: false,
  can_confirm: false,
  can_request_info: false,
  can_withdraw: false,
  can_decide: true,
  can_override: false,
  actions: [
    {
      id: 'a1',
      action: 'submitted',
      actor_id: 'user-1',
      actor_name: 'Pat Doe',
      note: null,
      created_at: '2026-11-11T15:00:00Z',
    },
  ],
  ...over,
});

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <ConfirmProvider>
        <Routes>
          <Route path="/attendance-waivers/:id" element={<AttendanceWaiverDecisionPage />} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );

describe('AttendanceWaiverDecisionPage', () => {
  beforeEach(() => {
    for (const mock of [mockGet, mockApprove, mockDeny, mockOverride, mockWithdraw]) mock.mockReset();
    mockGet.mockResolvedValue(request());
  });

  it('lists the filed documents under their neutral names, for download', async () => {
    const document = {
      id: 'att-1',
      ordinal: 1,
      filename: 'waiver-attachment-1.pdf',
      mime_type: 'application/pdf',
      file_size: 2048,
      uploaded_at: '2026-11-11T15:00:00Z',
    };
    mockGet.mockResolvedValue(request({ attachments: [document] }));
    const user = userEvent.setup();
    renderAt('/attendance-waivers/req-1');
    await user.click(await screen.findByRole('button', { name: 'Download waiver-attachment-1.pdf' }));
    expect(mockDownload).toHaveBeenCalledWith('req-1', document);
  });

  // Owner decision 2026-11-23: the member may take a document off a pending
  // request; the server says when (`can_remove_attachment`).
  describe('removing a document', () => {
    const filed = {
      id: 'att-1',
      ordinal: 1,
      filename: 'waiver-attachment-1.pdf',
      mime_type: 'application/pdf',
      file_size: 2048,
      uploaded_at: '2026-11-11T15:00:00Z',
    };

    beforeEach(() => {
      mockRemove.mockReset();
      mockRemove.mockResolvedValue({});
    });

    it('removes it after one confirmation and reloads the request', async () => {
      mockGet.mockResolvedValue(request({ attachments: [filed], can_remove_attachment: true, can_decide: false }));
      const user = userEvent.setup();
      renderAt('/attendance-waivers/req-1');

      await user.click(await screen.findByRole('button', { name: 'Remove waiver-attachment-1.pdf' }));
      const dialog = screen.getByRole('dialog');
      expect(mockRemove).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Remove document' }));

      expect(mockRemove).toHaveBeenCalledWith('req-1', 'att-1');
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('removes nothing when the member keeps it', async () => {
      mockGet.mockResolvedValue(request({ attachments: [filed], can_remove_attachment: true, can_decide: false }));
      const user = userEvent.setup();
      renderAt('/attendance-waivers/req-1');

      await user.click(await screen.findByRole('button', { name: 'Remove waiver-attachment-1.pdf' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep it' }));
      expect(mockRemove).not.toHaveBeenCalled();
    });

    it('offers no remove control when the server does not allow it', async () => {
      mockGet.mockResolvedValue(request({ attachments: [filed], can_remove_attachment: false }));
      renderAt('/attendance-waivers/req-1');
      expect(await screen.findByRole('button', { name: 'Download waiver-attachment-1.pdf' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remove waiver-attachment-1.pdf' })).not.toBeInTheDocument();
    });
  });

  it('shows the documents section when retention removed what was filed', async () => {
    mockGet.mockResolvedValue(
      request({
        attachments: [],
        can_attach: false,
        attachments_removed_count: 3,
        attachments_removed_at: '2025-11-09T12:00:00Z',
      })
    );
    renderAt('/attendance-waivers/req-1');
    expect(await screen.findByText('3 documents removed under retention on 11/9/2025.')).toBeInTheDocument();
  });

  it('shows no documents section when none are filed and none can be', async () => {
    mockGet.mockResolvedValue(request({ attachments: [], can_attach: false }));
    renderAt('/attendance-waivers/req-1');
    expect(await screen.findByText('Pat Doe asks to be excused')).toBeInTheDocument();
    expect(screen.queryByText('Supporting documents')).not.toBeInTheDocument();
  });

  it('pre-selects the emailed choice and decides nothing on load', async () => {
    renderAt('/attendance-waivers/req-1?action=deny');
    expect(await screen.findByRole('radio', { name: 'Deny' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Approve' })).not.toBeChecked();
    expect(mockGet).toHaveBeenCalledWith('req-1');
    expect(mockApprove).not.toHaveBeenCalled();
    expect(mockDeny).not.toHaveBeenCalled();
  });

  it('ignores an unknown action in the link', async () => {
    renderAt('/attendance-waivers/req-1?action=approve-all');
    expect(await screen.findByRole('radio', { name: 'Approve' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Deny' })).not.toBeChecked();
  });

  it('shows the reason and category the server returned', async () => {
    renderAt('/attendance-waivers/req-1');
    expect(await screen.findByText('Flu')).toBeInTheDocument();
    expect(screen.getByText('Illness')).toBeInTheDocument();
  });

  it('says when a pending request closes if nobody decides it', async () => {
    mockGet.mockResolvedValue(request({ expires_at: '2026-11-28T05:00:00Z' }));
    renderAt('/attendance-waivers/req-1');
    expect(await screen.findByText('If nobody decides')).toBeInTheDocument();
    expect(screen.getByText(/^Closes undecided on Saturday, November 28, 2026/)).toBeInTheDocument();
  });

  it('says nothing about closing once the request has expired', async () => {
    mockGet.mockResolvedValue(request({ status: 'expired', can_decide: false, expires_at: null }));
    renderAt('/attendance-waivers/req-1');
    expect(await screen.findByText('Expired')).toBeInTheDocument();
    expect(screen.queryByText('If nobody decides')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('shows no reason when the server withheld it', async () => {
    mockGet.mockResolvedValue(request({ reason: null, category: null }));
    renderAt('/attendance-waivers/req-1');
    await screen.findByText(/Pat Doe asks to be excused/);
    expect(screen.queryByText('Reason')).not.toBeInTheDocument();
  });

  it('refuses a denial with no note', async () => {
    const user = userEvent.setup();
    renderAt('/attendance-waivers/req-1?action=deny');
    await user.click(await screen.findByRole('button', { name: 'Record decision' }));
    expect(screen.getByText('Tell the member why the request is denied.', { selector: 'p' })).toBeInTheDocument();
    expect(mockDeny).not.toHaveBeenCalled();
  });

  it('denies with the note after one confirmation', async () => {
    mockDeny.mockResolvedValue(request({ status: 'denied', can_decide: false }));
    const user = userEvent.setup();
    renderAt('/attendance-waivers/req-1?action=deny');
    await user.type(await screen.findByLabelText(/Note to the member/), ' Mandatory drill ');
    await user.click(screen.getByRole('button', { name: 'Record decision' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Deny this request?' });
    expect(mockDeny).not.toHaveBeenCalled();
    await user.click(within(confirmDialog).getByRole('button', { name: 'Deny' }));
    expect(mockDeny).toHaveBeenCalledWith('req-1', 'Mandatory drill');
    expect(await screen.findByText('Denied')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record decision' })).not.toBeInTheDocument();
  });

  it('approves without a note, and not at all when the approver goes back', async () => {
    mockApprove.mockResolvedValue(request({ status: 'approved', can_decide: false }));
    const user = userEvent.setup();
    renderAt('/attendance-waivers/req-1?action=approve');
    await user.click(await screen.findByRole('button', { name: 'Record decision' }));
    await user.click(await screen.findByRole('button', { name: 'Go back' }));
    expect(mockApprove).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Record decision' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Approve this request?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Approve' }));
    expect(mockApprove).toHaveBeenCalledWith('req-1', undefined);
  });

  // The server sends the member's usage of the cap on a pending request the
  // viewer may decide, so a request past the limit is known before Approve.
  describe('the member’s waiver limit', () => {
    const capped = (used: number, cap: number) =>
      request({ cap, cap_period: 'calendar_year', cap_used: used, cap_remaining: Math.max(cap - used, 0) });

    it('shows how many the member has had approved for the session’s period', async () => {
      mockGet.mockResolvedValue(capped(1, 3));
      renderAt('/attendance-waivers/req-1');
      expect(await screen.findByText('Pat Doe has had 1 of 3 waivers approved for 2026 (2 left).')).toBeInTheDocument();
      expect(screen.queryByText(/would go past/)).not.toBeInTheDocument();
    });

    it('warns before deciding when approving would go past the limit', async () => {
      mockGet.mockResolvedValue(capped(2, 2));
      renderAt('/attendance-waivers/req-1?action=approve');
      const warning = await screen.findByText(/Approving this would go past the department’s limit/);
      expect(warning).toHaveTextContent(
        'Pat Doe has used all 2 waivers for 2026. Approving this would go past the department’s limit and will be refused.'
      );
    });

    it('words a limit of one', async () => {
      mockGet.mockResolvedValue(capped(1, 1));
      renderAt('/attendance-waivers/req-1');
      expect(await screen.findByText(/Approving this would go past/)).toHaveTextContent(
        'Pat Doe has used their only waiver for 2026.'
      );
    });

    it('says when approving uses the last waiver', async () => {
      mockGet.mockResolvedValue(capped(1, 2));
      mockApprove.mockResolvedValue(request({ status: 'approved', can_decide: false }));
      const user = userEvent.setup();
      renderAt('/attendance-waivers/req-1?action=approve');
      await user.click(await screen.findByRole('button', { name: 'Record decision' }));
      const confirmDialog = await screen.findByRole('dialog', { name: 'Approve this request?' });
      expect(confirmDialog).toHaveTextContent('This uses the last of their 2 waivers for 2026.');
    });

    it('shows nothing about a limit when the server sent none', async () => {
      renderAt('/attendance-waivers/req-1');
      await screen.findByText('Flu');
      expect(screen.queryByText(/waivers? approved/)).not.toBeInTheDocument();
    });
  });

  it('asks for a choice when the link carried none', async () => {
    const user = userEvent.setup();
    renderAt('/attendance-waivers/req-1');
    await user.click(await screen.findByRole('button', { name: 'Record decision' }));
    expect(screen.getByText('Choose approve or deny.', { selector: 'p' })).toBeInTheDocument();
  });

  it('shows the server’s refusal when someone else decided first', async () => {
    mockApprove.mockRejectedValue({
      response: { status: 400, data: { detail: 'This request was already decided.' } },
      isAxiosError: true,
    });
    const user = userEvent.setup();
    renderAt('/attendance-waivers/req-1?action=approve');
    await user.click(await screen.findByRole('button', { name: 'Record decision' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Approve this request?' })).getByRole('button', {
        name: 'Approve',
      })
    );
    expect(await screen.findByText('This request was already decided.')).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('offers no decision form to a viewer who may not decide', async () => {
    mockGet.mockResolvedValue(request({ can_decide: false, status: 'approved' }));
    renderAt('/attendance-waivers/req-1?action=approve');
    await screen.findByText(/Pat Doe asks to be excused/);
    expect(screen.queryByRole('button', { name: 'Record decision' })).not.toBeInTheDocument();
  });

  it('offers the Chief override only when the server allows it, and requires a reason', async () => {
    mockGet.mockResolvedValue(request({ status: 'denied', can_decide: false, can_override: true }));
    mockOverride.mockResolvedValue(request({ status: 'approved', chief_override: true, can_decide: false }));
    const user = userEvent.setup();
    renderAt('/attendance-waivers/req-1');
    await user.click(await screen.findByRole('button', { name: 'Approve on override' }));
    expect(screen.getByText('Give a reason for the override.', { selector: 'p' })).toBeInTheDocument();
    expect(mockOverride).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Reason for the override/), 'Documented emergency');
    await user.click(screen.getByRole('button', { name: 'Approve on override' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Override the denial?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Approve on override' }));
    expect(mockOverride).toHaveBeenCalledWith('req-1', 'Documented emergency');
  });

  it('hides the override from a viewer the server does not allow', async () => {
    mockGet.mockResolvedValue(request({ status: 'denied', can_decide: false, can_override: false }));
    renderAt('/attendance-waivers/req-1');
    await screen.findByText(/Pat Doe asks to be excused/);
    expect(screen.queryByRole('button', { name: 'Approve on override' })).not.toBeInTheDocument();
  });

  // The page is reused when the address moves to another request (a link in a
  // notification, the back button); the last request's refusal and the note
  // typed for it must not be carried onto the next one.
  it('starts afresh when another request is opened on the same page', async () => {
    mockGet.mockImplementation((id: string) =>
      Promise.resolve(id === 'req-2' ? request({ id: 'req-2', member_name: 'Sam Roe' }) : request())
    );
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/attendance-waivers/req-1']}>
        <ConfirmProvider>
          <Link to="/attendance-waivers/req-2">Next request</Link>
          <Routes>
            <Route path="/attendance-waivers/:id" element={<AttendanceWaiverDecisionPage />} />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>
    );
    await user.type(await screen.findByLabelText(/Note to the member/), 'Meant for Pat');
    await user.click(screen.getByRole('button', { name: 'Record decision' }));
    expect(screen.getByText('Choose approve or deny.', { selector: 'p' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Next request' }));

    expect(await screen.findByText(/Sam Roe asks to be excused/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Note to the member/)).toHaveValue('');
    expect(screen.queryByText('Choose approve or deny.')).not.toBeInTheDocument();
  });

  it('says a request it may not see was not found', async () => {
    mockGet.mockRejectedValue({ response: { status: 404, data: { detail: 'Request not found' } }, isAxiosError: true });
    renderAt('/attendance-waivers/req-9');
    expect(await screen.findByText('This request was not found, or it is not one you can see.')).toBeInTheDocument();
  });

  // Owner decision 2026-12-26: the Chief may approve their own training
  // request. Being able to withdraw it is what marks it as the viewer's own.
  describe('deciding your own request', () => {
    it('offers only approving it, in the first person, and records the approval', async () => {
      mockGet.mockResolvedValue(request({ can_withdraw: true }));
      mockApprove.mockResolvedValue(request({ status: 'approved', can_decide: false }));
      const user = userEvent.setup();
      renderAt('/attendance-waivers/req-1?action=deny');

      expect(await screen.findByRole('heading', { name: 'Excuse yourself' })).toBeInTheDocument();
      expect(screen.getByText(/As Chief you can approve your own request/)).toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Excuse myself' }));
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveTextContent('You will be excused from Ladder Drill');
      expect(mockApprove).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Excuse myself' }));
      expect(mockApprove).toHaveBeenCalledWith('req-1', undefined);
      expect(mockDeny).not.toHaveBeenCalled();
    });

    it('says when their own limit is used up', async () => {
      mockGet.mockResolvedValue(
        request({ can_withdraw: true, cap: 1, cap_period: 'calendar_year', cap_used: 1, cap_remaining: 0 })
      );
      renderAt('/attendance-waivers/req-1');
      expect(await screen.findByText(/You have used your only waiver/)).toBeInTheDocument();
      expect(screen.queryByText(/a Chief can still approve/)).not.toBeInTheDocument();
    });
  });
});
