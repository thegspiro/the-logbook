import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { AttendanceWaiverEligibility, AttendanceWaiverRequest } from '../../types/attendanceWaiver';

const { meeting, training, toast } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  meeting: {
    getEligibility: vi.fn(),
    get: vi.fn(),
    respond: vi.fn(),
    confirm: vi.fn(),
    withdraw: vi.fn(),
    listMine: vi.fn(),
    withdrawSeries: vi.fn(),
  },
  training: { getEligibility: vi.fn(), get: vi.fn(), listMine: vi.fn() },
}));
vi.mock('../../services/attendanceWaiverService', () => ({
  attendanceWaiverService: training,
  meetingWaiverService: meeting,
}));
vi.mock('react-hot-toast', () => ({ default: toast }));

import AttendanceWaiverCard from './AttendanceWaiverCard';
import { MEETING_WAIVER_WORKFLOW, TRAINING_WAIVER_WORKFLOW } from '../../utils/attendanceWaiverWorkflows';

const eligibility = (over: Partial<AttendanceWaiverEligibility> = {}): AttendanceWaiverEligibility => ({
  event_id: 'evt-1',
  allowed: true,
  refusal_code: null,
  refusal: null,
  deadline: '2026-11-20T23:00:00Z',
  deadline_preset: 'before_start',
  session_date: '2026-11-20',
  cap: null,
  cap_period: 'calendar_year',
  cap_used: null,
  cap_remaining: null,
  on_leave: false,
  leave_notice: null,
  categories: [],
  category_required: false,
  reason_text: 'optional',
  attachment: 'off',
  existing_request_id: null,
  existing_request_status: null,
  ...over,
});

const request = (over: Partial<AttendanceWaiverRequest> = {}): AttendanceWaiverRequest => ({
  id: 'req-1',
  workflow: 'business_meeting',
  user_id: 'user-1',
  member_name: 'Pat Doe',
  event_id: 'evt-1',
  event_title: 'November Business Meeting',
  event_start: '2026-11-20T23:00:00Z',
  session_date: '2026-11-20',
  status: 'pending',
  category: null,
  reason: null,
  submitted_at: '2026-11-11T15:00:00Z',
  decided_at: null,
  decided_by: null,
  decided_by_name: null,
  chief_override: false,
  info_requested_at: null,
  reconfirm_requested_at: null,
  can_withdraw: true,
  can_respond: false,
  can_confirm: false,
  can_request_info: false,
  can_decide: false,
  can_override: false,
  actions: [],
  ...over,
});

const render = (workflow = MEETING_WAIVER_WORKFLOW) =>
  renderWithRouter(
    <AttendanceWaiverCard eventId="evt-1" eventTitle="November Business Meeting" timezone="UTC" workflow={workflow} />
  );

const BATCH = 'batch-1';
const nov = request({ series_batch_id: BATCH });
const dec = request({
  id: 'req-2',
  event_id: 'evt-2',
  event_title: 'December Business Meeting',
  session_date: '2026-12-18',
  series_batch_id: BATCH,
});
const jan = request({
  id: 'req-3',
  event_id: 'evt-3',
  event_title: 'January Business Meeting',
  session_date: '2027-01-15',
  series_batch_id: BATCH,
});
const pendingHere = eligibility({ allowed: false, existing_request_id: 'req-1', existing_request_status: 'pending' });

/**
 * Owner decision 2026-12-15: a member withdraws a whole business-meeting
 * series from a meeting's page, since meetings have no list like My
 * Training's. The button covers the series' requests that can still be
 * withdrawn, and the officers get one email naming every meeting.
 */
describe('Withdraw all on a business meeting in a series', () => {
  beforeEach(() => {
    Object.values(meeting).forEach((m) => m.mockReset());
    Object.values(training).forEach((m) => m.mockReset());
    Object.values(toast).forEach((m) => m.mockReset());
    meeting.getEligibility.mockResolvedValue(pendingHere);
    meeting.get.mockResolvedValue(nov);
  });

  it('offers it while two or more of the series can be withdrawn, and only those', async () => {
    meeting.listMine.mockResolvedValue([
      jan,
      request({ id: 'other', series_batch_id: 'another-batch' }),
      dec,
      nov,
      request({ id: 'decided', series_batch_id: BATCH, status: 'approved', can_withdraw: false }),
    ]);
    render();

    expect(await screen.findByRole('button', { name: 'Withdraw all 3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Withdraw request' })).toBeInTheDocument();
  });

  it('names every date in the confirmation and withdraws the waiting ones', async () => {
    meeting.listMine.mockResolvedValue([jan, dec, nov]);
    meeting.withdrawSeries.mockResolvedValue([
      { ...nov, status: 'withdrawn' },
      { ...dec, status: 'withdrawn' },
      { ...jan, status: 'withdrawn' },
    ]);
    const user = userEvent.setup();
    render();

    await user.click(await screen.findByRole('button', { name: 'Withdraw all 3' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw 3 requests?' });
    expect(dialog).toHaveTextContent('3 meetings on Nov 20, 2026, Dec 18, 2026 and Jan 15, 2027');
    expect(dialog).toHaveTextContent('each will count toward your meeting attendance');
    expect(dialog).toHaveTextContent('one email naming every meeting withdrawn');
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw all' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('3 requests withdrawn'));
    // Earliest meeting first, as the confirmation lists them.
    expect(meeting.withdrawSeries).toHaveBeenCalledWith(BATCH, ['req-1', 'req-2', 'req-3']);
    // The card reads the server again rather than trusting its copy.
    expect(meeting.getEligibility).toHaveBeenCalledTimes(2);
  });

  it('says how many were left when some were decided meanwhile', async () => {
    meeting.listMine.mockResolvedValue([dec, nov]);
    meeting.withdrawSeries.mockResolvedValue([{ ...nov, status: 'withdrawn' }]);
    const user = userEvent.setup();
    render();

    await user.click(await screen.findByRole('button', { name: 'Withdraw all 2' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw all' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        '1 request withdrawn. 1 had already been decided, so it was left as it is.'
      )
    );
  });

  it('does nothing when the member keeps them', async () => {
    meeting.listMine.mockResolvedValue([dec, nov]);
    const user = userEvent.setup();
    render();

    await user.click(await screen.findByRole('button', { name: 'Withdraw all 2' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep them' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(meeting.withdrawSeries).not.toHaveBeenCalled();
  });

  it('shows a refusal and reads the card again', async () => {
    meeting.listMine.mockResolvedValue([dec, nov]);
    meeting.withdrawSeries.mockRejectedValue(new Error('These requests are no longer yours to withdraw'));
    const user = userEvent.setup();
    render();

    await user.click(await screen.findByRole('button', { name: 'Withdraw all 2' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw all' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('These requests are no longer yours to withdraw'));
    expect(meeting.getEligibility).toHaveBeenCalledTimes(2);
  });

  it('is not offered for a request on its own, or a series with one left to withdraw', async () => {
    meeting.get.mockResolvedValue(request());
    render();
    expect(await screen.findByRole('button', { name: 'Withdraw request' })).toBeInTheDocument();
    expect(meeting.listMine).not.toHaveBeenCalled();
  });

  it('is not offered when only this meeting of the series is still waiting', async () => {
    meeting.listMine.mockResolvedValue([nov, { ...dec, status: 'approved', can_withdraw: false }]);
    render();
    await waitFor(() => expect(meeting.listMine).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Withdraw request' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Withdraw all/ })).not.toBeInTheDocument();
  });

  it('leaves the card as it was when the list cannot be read', async () => {
    meeting.listMine.mockRejectedValue(new Error('offline'));
    render();
    await waitFor(() => expect(meeting.listMine).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Withdraw request' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Withdraw all/ })).not.toBeInTheDocument();
  });

  it('is offered beside Confirm when the series moved, without confirming first', async () => {
    const moved = { reconfirm_requested_at: '2026-11-13T12:00:00Z', can_confirm: true };
    meeting.get.mockResolvedValue({ ...nov, ...moved });
    meeting.listMine.mockResolvedValue([
      { ...jan, ...moved },
      { ...dec, ...moved },
      { ...nov, ...moved },
    ]);
    meeting.withdrawSeries.mockResolvedValue([]);
    const user = userEvent.setup();
    render();

    expect(await screen.findByText(/This meeting moved to/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Withdraw all 3' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw all' }));
    await waitFor(() => expect(meeting.withdrawSeries).toHaveBeenCalledWith(BATCH, ['req-1', 'req-2', 'req-3']));
    expect(meeting.confirm).not.toHaveBeenCalled();
  });

  it('is left to My Training for a training session', async () => {
    training.getEligibility.mockResolvedValue(pendingHere);
    training.get.mockResolvedValue({ ...nov, workflow: 'training_session' });
    render(TRAINING_WAIVER_WORKFLOW);
    expect(await screen.findByRole('button', { name: 'Withdraw request' })).toBeInTheDocument();
    expect(training.listMine).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Withdraw all/ })).not.toBeInTheDocument();
  });
});
