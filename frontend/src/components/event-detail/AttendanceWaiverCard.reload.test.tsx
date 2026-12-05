/**
 * The card reports the server's answer to the page, whose RSVP form asks to
 * be excused on a decline (owner decision 2026-12-05), and reads it again
 * when the page says an RSVP may have changed it.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithRouter } from '../../test/utils';
import type { AttendanceWaiverEligibility } from '../../types/attendanceWaiver';

const mockEligibility = vi.fn();
const mockGet = vi.fn();
vi.mock('../../services/attendanceWaiverService', () => ({
  attendanceWaiverService: {
    getEligibility: (...args: unknown[]) => mockEligibility(...args) as unknown,
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    submit: vi.fn(),
    withdraw: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import AttendanceWaiverCard from './AttendanceWaiverCard';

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
  existing_request_id: null,
  existing_request_status: null,
  ...over,
});

describe('AttendanceWaiverCard eligibility report', () => {
  beforeEach(() => {
    mockEligibility.mockReset();
    mockGet.mockReset();
  });

  it('hands the page the server answer', async () => {
    const answer = eligibility({ allowed: true });
    mockEligibility.mockResolvedValue(answer);
    const onEligibility = vi.fn();
    renderWithRouter(
      <AttendanceWaiverCard eventId="evt-1" eventTitle="Ladder Drill" timezone="UTC" onEligibility={onEligibility} />
    );
    await vi.waitFor(() => expect(onEligibility).toHaveBeenCalledWith(answer));
  });

  it('reports null when the answer cannot be read', async () => {
    mockEligibility.mockRejectedValue(new Error('offline'));
    const onEligibility = vi.fn();
    renderWithRouter(
      <AttendanceWaiverCard eventId="evt-1" eventTitle="Ladder Drill" timezone="UTC" onEligibility={onEligibility} />
    );
    await vi.waitFor(() => expect(onEligibility).toHaveBeenCalledWith(null));
  });
});

describe('AttendanceWaiverCard after an RSVP', () => {
  beforeEach(() => {
    mockEligibility.mockReset();
    mockGet.mockReset();
  });

  it('reads the answer again when the page changes reloadKey', async () => {
    mockEligibility.mockResolvedValue(eligibility());
    const { rerender } = renderWithRouter(
      <AttendanceWaiverCard eventId="evt-1" eventTitle="Ladder Drill" timezone="UTC" reloadKey={0} />
    );
    await vi.waitFor(() => expect(mockEligibility).toHaveBeenCalledTimes(1));

    rerender(<AttendanceWaiverCard eventId="evt-1" eventTitle="Ladder Drill" timezone="UTC" reloadKey={1} />);

    await vi.waitFor(() => expect(mockEligibility).toHaveBeenCalledTimes(2));
  });
});
