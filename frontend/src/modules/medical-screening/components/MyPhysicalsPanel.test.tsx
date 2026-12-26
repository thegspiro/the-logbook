/**
 * "Your physicals" (owner decision 2026-12-07): the member books and marks
 * done their own physicals, and may claim the time as admin hours.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MyScreeningItem, MyScreenings } from '../types';
import { useAuthStore } from '../../../stores/authStore';

const getMyScreenings = vi.fn();
const setMyAppointment = vi.fn();
const completeMyScreening = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    getMyScreenings: (...a: unknown[]) => getMyScreenings(...a) as unknown,
    setMyAppointment: (...a: unknown[]) => setMyAppointment(...a) as unknown,
    completeMyScreening: (...a: unknown[]) => completeMyScreening(...a) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { MyPhysicalsPanel } from './MyPhysicalsPanel';

const ITEM: MyScreeningItem = {
  requirement_id: 'req-1',
  requirement_name: 'Annual Physical',
  is_compliant: false,
  expiring_soon: false,
  due_date: null,
  in_grace_period: false,
  last_done: null,
  self_recorded: false,
  appointment: null,
};

const mine = (items: MyScreeningItem[], claims = false): MyScreenings => ({
  member_view: 'standing',
  duty_clearance: 'not_applicable',
  items,
  claims_admin_hours: claims,
});

const signIn = (): void =>
  useAuthStore.setState({
    user: {
      id: 'me',
      username: 'member',
      email: 'member@example.com',
      organization_id: 'org-1',
      timezone: 'America/New_York',
      roles: [],
      positions: [],
      rank: null,
      membership_type: 'active',
      permissions: [],
      is_active: true,
      email_verified: true,
      mfa_enabled: false,
      password_expired: false,
      must_change_password: false,
      bottom_nav_slots: null,
    },
  });

describe('MyPhysicalsPanel', () => {
  beforeEach(() => {
    // Only Date is faked, so user-event's own timers still run. 15:00 UTC is
    // 10:00 on Dec 7 in New York, the member's timezone.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T15:00:00Z'));
    getMyScreenings.mockReset();
    setMyAppointment.mockReset();
    completeMyScreening.mockReset();
    getMyScreenings.mockResolvedValue(mine([ITEM]));
    signIn();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('announces that it is loading', () => {
    getMyScreenings.mockReturnValue(new Promise(() => {}));
    render(<MyPhysicalsPanel />);
    // The marker is what makes RouteAnnouncer wait for the page to load.
    expect(screen.getByRole('status', { name: 'Loading your physicals' })).toHaveAttribute('data-loading-indicator');
  });

  describe('the list', () => {
    it.each([
      [{ is_compliant: false }, 'Not up to date'],
      [{ is_compliant: true, due_date: '2027-11-30' }, 'Up to date until Nov 30, 2027'],
      [
        { is_compliant: true, awaiting_result_since: '2026-12-01' },
        'Up to date. Visit on Dec 1, 2026, waiting on the doctor',
      ],
      [
        { is_compliant: false, awaiting_result_since: '2026-12-01' },
        'Not up to date yet. Visit on Dec 1, 2026, waiting on the doctor',
      ],
      [{ is_compliant: true, expiring_soon: true, due_date: '2026-12-20' }, 'Due by Dec 20, 2026'],
      [
        { is_compliant: true, expiring_soon: true, in_grace_period: true, due_date: '2026-12-01' },
        'Past due Dec 1, 2026, still in the grace period',
      ],
    ])('reports the standing the backend decided: %o', async (standing, text) => {
      getMyScreenings.mockResolvedValue(mine([{ ...ITEM, ...standing }]));
      render(<MyPhysicalsPanel />);

      expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it('shows the booked appointment with its time', async () => {
      getMyScreenings.mockResolvedValue(
        mine([{ ...ITEM, appointment: { record_id: 'r1', scheduled_date: '2026-12-15', scheduled_time: '09:30:00' } }])
      );
      render(<MyPhysicalsPanel />);

      expect(await screen.findByText('Booked for Tue, Dec 15, 2026 at 9:30 AM')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Change date for Annual Physical' })).toBeInTheDocument();
    });

    it('shows nothing when no requirement applies to the member', async () => {
      getMyScreenings.mockResolvedValue(mine([]));
      const { container } = render(<MyPhysicalsPanel />);

      await vi.waitFor(() => expect(getMyScreenings).toHaveBeenCalled());
      await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
    });

    it('offers a retry when the list cannot be loaded', async () => {
      const user = userEvent.setup();
      getMyScreenings.mockRejectedValueOnce(new Error('offline'));
      render(<MyPhysicalsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('Annual Physical')).toBeInTheDocument();
    });
  });

  describe('setting the appointment', () => {
    it('sends the date, the time and the email choice, and shows what came back', async () => {
      const user = userEvent.setup();
      setMyAppointment.mockResolvedValue(
        mine([{ ...ITEM, appointment: { record_id: 'r1', scheduled_date: '2026-12-15', scheduled_time: '09:30:00' } }])
      );
      render(<MyPhysicalsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Set date for Annual Physical' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Date/), '2026-12-15');
      await user.type(within(dialog).getByLabelText(/^Time/), '09:30');
      await user.click(within(dialog).getByRole('button', { name: 'Save appointment' }));

      expect(setMyAppointment).toHaveBeenCalledWith('req-1', {
        scheduled_date: '2026-12-15',
        scheduled_time: '09:30',
        notify: true,
      });
      expect(await screen.findByText('Booked for Tue, Dec 15, 2026 at 9:30 AM')).toBeInTheDocument();
    });

    it('sends no email when the member clears the box', async () => {
      const user = userEvent.setup();
      setMyAppointment.mockResolvedValue(mine([ITEM]));
      render(<MyPhysicalsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Set date for Annual Physical' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Date/), '2026-12-15');
      await user.click(within(dialog).getByRole('checkbox', { name: /Email me a confirmation/ }));
      await user.click(within(dialog).getByRole('button', { name: 'Save appointment' }));

      expect(setMyAppointment).toHaveBeenCalledWith('req-1', {
        scheduled_date: '2026-12-15',
        scheduled_time: undefined,
        notify: false,
      });
    });

    it('refuses a date already past, pointing at "mark done"', async () => {
      const user = userEvent.setup();
      render(<MyPhysicalsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Set date for Annual Physical' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Date/), '2026-12-01');
      await user.click(within(dialog).getByRole('button', { name: 'Save appointment' }));

      expect(setMyAppointment).not.toHaveBeenCalled();
      expect(within(dialog).getByLabelText(/^Date/)).toHaveAttribute('aria-invalid', 'true');
      expect(within(dialog).getAllByText(/mark it done instead/).length).toBeGreaterThan(0);
    });
  });

  describe('marking it done', () => {
    it('sends the date with no hours when the department offers none', async () => {
      const user = userEvent.setup();
      completeMyScreening.mockResolvedValue({ ...mine([{ ...ITEM, is_compliant: true }]), hours_claimed: false });
      render(<MyPhysicalsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Mark done for Annual Physical' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByRole('checkbox', { name: /admin hours/ })).not.toBeInTheDocument();
      // Today, in the member's timezone, is the default.
      expect(within(dialog).getByLabelText(/^Date it was done/)).toHaveValue('2026-12-07');
      await user.click(within(dialog).getByRole('button', { name: 'Mark done' }));

      expect(completeMyScreening).toHaveBeenCalledWith('req-1', {
        completed_date: '2026-12-07',
        hours_start: undefined,
        hours_end: undefined,
      });
      expect(await screen.findByText('Up to date')).toBeInTheDocument();
    });

    it('defaults to the booked date once it has passed', async () => {
      const user = userEvent.setup();
      getMyScreenings.mockResolvedValue(
        mine([{ ...ITEM, appointment: { record_id: 'r1', scheduled_date: '2026-12-04', scheduled_time: null } }])
      );
      render(<MyPhysicalsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Mark done for Annual Physical' }));

      expect(within(await screen.findByRole('dialog')).getByLabelText(/^Date it was done/)).toHaveValue('2026-12-04');
    });

    it('claims the time in the department timezone, sent as UTC', async () => {
      const user = userEvent.setup();
      getMyScreenings.mockResolvedValue(mine([ITEM], true));
      completeMyScreening.mockResolvedValue({ ...mine([{ ...ITEM, is_compliant: true }], true), hours_claimed: true });
      render(<MyPhysicalsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Mark done for Annual Physical' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('checkbox', { name: /Claim the time as admin hours/ }));
      await user.type(within(dialog).getByLabelText(/^Started/), '08:00');
      await user.type(within(dialog).getByLabelText(/^Finished/), '09:15');
      await user.click(within(dialog).getByRole('button', { name: 'Mark done' }));

      // 08:00 and 09:15 in New York on Dec 7 are 13:00 and 14:15 UTC.
      expect(completeMyScreening).toHaveBeenCalledWith('req-1', {
        completed_date: '2026-12-07',
        hours_start: '2026-12-07T13:00:00.000Z',
        hours_end: '2026-12-07T14:15:00.000Z',
      });
    });

    it('refuses an end before the start before sending anything', async () => {
      const user = userEvent.setup();
      getMyScreenings.mockResolvedValue(mine([ITEM], true));
      render(<MyPhysicalsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Mark done for Annual Physical' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('checkbox', { name: /Claim the time as admin hours/ }));
      await user.type(within(dialog).getByLabelText(/^Started/), '10:00');
      await user.type(within(dialog).getByLabelText(/^Finished/), '09:00');
      await user.click(within(dialog).getByRole('button', { name: 'Mark done' }));

      expect(completeMyScreening).not.toHaveBeenCalled();
      expect(within(dialog).getByLabelText(/^Finished/)).toHaveAttribute('aria-invalid', 'true');
    });

    it("shows the server's refusal, such as hours that overlap an entry", async () => {
      const user = userEvent.setup();
      getMyScreenings.mockResolvedValue(mine([ITEM], true));
      completeMyScreening.mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 400,
          data: { detail: 'This time range overlaps with an existing entry. Please adjust the times.' },
        },
      });
      render(<MyPhysicalsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Mark done for Annual Physical' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('checkbox', { name: /Claim the time as admin hours/ }));
      await user.type(within(dialog).getByLabelText(/^Started/), '08:00');
      await user.type(within(dialog).getByLabelText(/^Finished/), '09:00');
      await user.click(within(dialog).getByRole('button', { name: 'Mark done' }));

      expect(await within(dialog).findByText(/overlaps with an existing entry/)).toBeInTheDocument();
    });
  });
});
