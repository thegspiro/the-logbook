import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const signupForShift = vi.fn();
const withdrawSignup = vi.fn();
const createAssignment = vi.fn();
const joinSheetWaitlist = vi.fn();
const leaveSheetWaitlist = vi.fn();
const getVolunteerSeats = vi.fn();
const getShift = vi.fn();
const getTradeCandidates = vi.fn();
const getStandingClaimForShift = vi.fn();
const createSwapRequest = vi.fn();
// Which permissions the viewer holds; assigning needs scheduling.assign.
const granted = vi.hoisted(() => ({ current: [] as string[] }));

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    signupForShift: (...args: unknown[]) => signupForShift(...args) as unknown,
    withdrawSignup: (...args: unknown[]) => withdrawSignup(...args) as unknown,
    createAssignment: (...args: unknown[]) => createAssignment(...args) as unknown,
    joinSheetWaitlist: (...args: unknown[]) => joinSheetWaitlist(...args) as unknown,
    leaveSheetWaitlist: (...args: unknown[]) => leaveSheetWaitlist(...args) as unknown,
    getShift: (...args: unknown[]) => getShift(...args) as unknown,
    getTradeCandidates: (...args: unknown[]) => getTradeCandidates(...args) as unknown,
    getStandingClaimForShift: (...args: unknown[]) => getStandingClaimForShift(...args) as unknown,
    createSwapRequest: (...args: unknown[]) => createSwapRequest(...args) as unknown,
  },
}));
vi.mock('../../stores/authStore', () => {
  const state = () => ({ checkPermission: (p: string) => granted.current.includes(p) });
  return {
    useAuthStore: Object.assign(
      (selector?: (s: ReturnType<typeof state>) => unknown) => (selector ? selector(state()) : state()),
      { getState: state }
    ),
  };
});
vi.mock('../../modules/scheduling/store/schedulingStore', () => {
  const state = {
    members: [
      { id: 'm-9', label: 'Pat Doe', outreachEligible: true },
      { id: 'm-3', label: 'Lee Park', outreachEligible: true },
      // Suspended, in a department that lets suspended members work shifts
      // but not attend events: a duty shift may seat them, a sheet may not.
      { id: 'm-5', label: 'Sam Suspended', outreachEligible: false },
    ],
    membersLoaded: true,
    loadMembers: () => Promise.resolve(),
    // Read by the schedule board's offer dialog (useSignupWindow).
    settingsLoaded: true,
    loadSettings: () => Promise.resolve(),
    signupClosesMinutesBefore: 0,
    lateSignupGraceMinutes: 0,
    openEndedCushionHours: 0,
  };
  return { useSchedulingStore: (selector: (s: typeof state) => unknown) => selector(state) };
});
vi.mock('../../services/api', () => ({
  eventService: {
    getVolunteerSeats: (...args: unknown[]) => getVolunteerSeats(...args) as unknown,
  },
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: (...args: unknown[]) => toastError(...args) as unknown },
}));

import { renderWithRouter } from '../../test/utils';
import EventVolunteerSignupCard from './EventVolunteerSignupCard';
import type { EventVolunteerSeatBoard } from '../../types/event';
import { toLocalISODate } from '../../utils/dateFormatting';

const board = (overrides: Partial<EventVolunteerSeatBoard> = {}): EventVolunteerSeatBoard => ({
  shift_id: 'shift-7',
  seats: [
    { role: 'tour_guide', label: 'Tour Guide', member_name: 'Gabriel Spiro', is_me: false },
    { role: 'tour_guide', label: 'Tour Guide', member_name: null, is_me: false },
    { role: 'educator', label: 'Educator', member_name: null, is_me: false },
  ],
  signed_up: false,
  my_role_label: null,
  ...overrides,
});

describe('EventVolunteerSignupCard', () => {
  beforeEach(() => {
    granted.current = [];
    signupForShift.mockReset();
    signupForShift.mockResolvedValue({});
    withdrawSignup.mockReset();
    withdrawSignup.mockResolvedValue(undefined);
    createAssignment.mockReset();
    createAssignment.mockResolvedValue({});
    joinSheetWaitlist.mockReset();
    joinSheetWaitlist.mockResolvedValue(undefined);
    leaveSheetWaitlist.mockReset();
    leaveSheetWaitlist.mockResolvedValue(undefined);
    getVolunteerSeats.mockReset();
    getVolunteerSeats.mockResolvedValue(board());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists every seat as the shift crew board does, held or open', async () => {
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    expect(await screen.findByText('Gabriel Spiro')).toBeInTheDocument();
    expect(screen.getAllByText('Open position')).toHaveLength(2);
    expect(screen.getByText('1 of 3 signed up')).toBeInTheDocument();
    expect(screen.getByText('2 open')).toBeInTheDocument();
    expect(getVolunteerSeats).toHaveBeenCalledWith('ev-1');
  });

  it('counts essential seats first and marks the optional ones', async () => {
    getVolunteerSeats.mockResolvedValue(
      board({
        seats: [
          { role: 'tour_guide', label: 'Tour Guide', member_name: 'Gabriel Spiro', is_me: false, essential: true },
          { role: 'tour_guide', label: 'Tour Guide', member_name: null, is_me: false, essential: true },
          { role: 'greeter', label: 'Greeter', member_name: 'Lee Park', is_me: false, essential: false },
          { role: 'educator', label: 'Educator', member_name: null, is_me: false, essential: false },
        ],
      })
    );
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    expect(await screen.findByText('Essential 1/2 · 2 of 4 signed up')).toBeInTheDocument();
    expect(screen.getByText('Open position')).toBeInTheDocument();
    expect(screen.getByText('Optional position')).toBeInTheDocument();
    expect(screen.getByText('Greeter (optional)')).toBeInTheDocument();
  });

  it("signs the member up for that seat's role and re-reads the seats", async () => {
    const user = userEvent.setup();
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    getVolunteerSeats.mockResolvedValueOnce(
      board({
        seats: [
          { role: 'tour_guide', label: 'Tour Guide', member_name: 'Gabriel Spiro', is_me: false },
          { role: 'tour_guide', label: 'Tour Guide', member_name: null, is_me: false },
          { role: 'educator', label: 'Educator', member_name: 'Pat Doe', is_me: true },
        ],
        signed_up: true,
        my_role_label: 'Educator',
      })
    );
    await user.click(await screen.findByRole('button', { name: 'Sign myself up as Educator' }));

    await waitFor(() => expect(signupForShift).toHaveBeenCalledWith('shift-7', { outreach_role: 'educator' }));
    expect(await screen.findByText(/You are signed up as Educator/)).toBeInTheDocument();
    expect(screen.getByText('(You)')).toBeInTheDocument();
    // Signed up: no seat is offered again, which the cached event detail used to do.
    expect(screen.queryByRole('button', { name: /Sign myself up/ })).not.toBeInTheDocument();
    expect(getVolunteerSeats).toHaveBeenCalledTimes(2);
  });

  it("lets a long name wrap rather than cut off the member's own (You)", async () => {
    getVolunteerSeats.mockResolvedValue(
      board({
        seats: [
          { role: 'educator', label: 'Educator', member_name: 'Lt. Morgan Alexandra Fitzgerald-Hughes', is_me: true },
        ],
        signed_up: true,
        my_role_label: 'Educator',
      })
    );
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    const name = await screen.findByText(/Lt\. Morgan Alexandra Fitzgerald-Hughes/);
    // On a phone Give up and Offer leave the name little room, and a
    // truncated line hid "(You)" behind its ellipsis.
    expect(name).not.toHaveClass('truncate');
    expect(name).toHaveClass('wrap-break-word');
    expect(name).toHaveTextContent('(You)');
  });

  it('offers no seat once the event is over', async () => {
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast />);
    expect(await screen.findByText('Gabriel Spiro')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign myself up/ })).not.toBeInTheDocument();
  });

  it('says why when the seats cannot be read', async () => {
    getVolunteerSeats.mockReset();
    getVolunteerSeats.mockRejectedValue(new Error('Network Error'));
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('lets a member give up their own spot, after confirming', async () => {
    const user = userEvent.setup();
    getVolunteerSeats.mockResolvedValue(
      board({
        seats: [{ role: 'educator', label: 'Educator', member_name: 'Pat Doe', is_me: true }],
        signed_up: true,
        my_role_label: 'Educator',
      })
    );
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    await user.click(await screen.findByRole('button', { name: 'Give up my spot as Educator' }));
    const dialog = await screen.findByRole('dialog');
    expect(withdrawSignup).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Give up my spot' }));

    await waitFor(() => expect(withdrawSignup).toHaveBeenCalledWith('shift-7'));
    expect(getVolunteerSeats).toHaveBeenCalledTimes(2);
  });

  // Owner decision, 2026-12-12: hand the spot to a named colleague from here,
  // through the schedule board's own offer, so the seat is held until they accept.
  it('offers the spot to a named colleague, keeping it until they accept', async () => {
    // Only Date is faked, so userEvent and waitFor keep their real timers.
    // Pinned before the hardcoded shift's 15:00Z start: past it, the signup
    // window the offer dialog gates on reads as closed and the dialog never
    // opens (same shape as Pitfall #40 -- this fixture names an absolute
    // "today" rather than a time relative to the test, so it drifted closed
    // once run later in the same day it was written).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    granted.current = ['scheduling.swap', 'scheduling.view'];
    const user = userEvent.setup();
    getVolunteerSeats.mockResolvedValue(
      board({
        seats: [{ role: 'educator', label: 'Educator', member_name: 'Pat Doe', is_me: true }],
        signed_up: true,
        my_role_label: 'Educator',
      })
    );
    // A week out, read as the test runs: an offer is refused once the shift
    // has started, so a fixed date turned this test red the day it passed.
    const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    start.setUTCHours(15, 0, 0, 0);
    const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);
    getShift.mockReset();
    getShift.mockResolvedValue({
      id: 'shift-7',
      organization_id: 'org',
      shift_date: toLocalISODate(start, 'UTC'),
      start_time: start.toISOString(),
      end_time: end.toISOString(),
      is_outreach: true,
      positions: [{ position: 'volunteer', required: true }],
      attendee_count: 1,
      call_count: 0,
      is_finalized: false,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      roster: [{ assignment_id: 'a1', user_id: 'me', user_name: 'Pat Doe', position: 'volunteer', status: 'assigned' }],
    });
    getTradeCandidates.mockReset();
    getTradeCandidates.mockResolvedValue([
      { user_id: 'u9', user_name: 'Lee Park', position: 'volunteer', shifts_this_month: 1, owes_trade: false },
    ]);
    getStandingClaimForShift.mockReset();
    getStandingClaimForShift.mockResolvedValue(null);
    createSwapRequest.mockReset();
    createSwapRequest.mockResolvedValue({ id: 'sw1' });
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    await user.click(await screen.findByRole('button', { name: 'Offer my spot as Educator to someone' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /continue/i }));
    await user.click(await within(dialog).findByText('Lee Park'));
    await user.click(within(dialog).getByRole('button', { name: 'Send offer to Lee Park' }));

    await waitFor(() =>
      expect(createSwapRequest).toHaveBeenCalledWith({ offering_shift_id: 'shift-7', target_user_id: 'u9' })
    );
    expect(getShift).toHaveBeenCalledWith('shift-7');
    expect(await within(dialog).findByText(/on the roster until Lee Park accepts\./)).toBeInTheDocument();
    expect(withdrawSignup).not.toHaveBeenCalled();
  });

  it('offers no handoff without the grants the offer needs', async () => {
    granted.current = ['scheduling.view'];
    getVolunteerSeats.mockResolvedValue(
      board({
        seats: [{ role: 'educator', label: 'Educator', member_name: 'Pat Doe', is_me: true }],
        signed_up: true,
        my_role_label: 'Educator',
      })
    );
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    expect(await screen.findByRole('button', { name: 'Give up my spot as Educator' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Offer my spot as Educator to someone' })).not.toBeInTheDocument();
  });

  it('says why, rather than opening the offer, once signups have closed', async () => {
    granted.current = ['scheduling.swap', 'scheduling.view'];
    const user = userEvent.setup();
    getVolunteerSeats.mockResolvedValue(
      board({
        seats: [{ role: 'educator', label: 'Educator', member_name: 'Pat Doe', is_me: true }],
        signed_up: true,
        my_role_label: 'Educator',
      })
    );
    const started = new Date(Date.now() - 60 * 60 * 1000);
    toastError.mockReset();
    createSwapRequest.mockReset();
    getShift.mockReset();
    getShift.mockResolvedValue({
      id: 'shift-7',
      organization_id: 'org',
      shift_date: started.toISOString().split('T')[0] ?? '',
      start_time: started.toISOString(),
      end_time: new Date(started.getTime() + 3 * 60 * 60 * 1000).toISOString(),
      is_outreach: true,
      positions: [{ position: 'volunteer', required: true }],
      attendee_count: 1,
      call_count: 0,
      is_finalized: false,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      roster: [],
    });
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    await user.click(await screen.findByRole('button', { name: 'Offer my spot as Educator to someone' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/could no longer accept/)));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(createSwapRequest).not.toHaveBeenCalled();
  });

  it('keeps the spot when the member changes their mind', async () => {
    const user = userEvent.setup();
    getVolunteerSeats.mockResolvedValue(
      board({ seats: [{ role: 'educator', label: 'Educator', member_name: 'Pat Doe', is_me: true }], signed_up: true })
    );
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    await user.click(await screen.findByRole('button', { name: 'Give up my spot as Educator' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep it' }));

    expect(withdrawSignup).not.toHaveBeenCalled();
  });

  it('offers no "Assign someone" without scheduling.assign', async () => {
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);
    expect(await screen.findByText('Gabriel Spiro')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Assign someone/ })).not.toBeInTheDocument();
  });

  it("lets an officer assign someone to an open seat in that seat's role", async () => {
    granted.current = ['scheduling.assign'];
    const user = userEvent.setup();
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    await user.click(await screen.findByRole('button', { name: 'Assign someone as Educator' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Assign someone as Educator' }), 'm-3');
    await user.click(screen.getByRole('button', { name: 'Assign' }));

    await waitFor(() =>
      expect(createAssignment).toHaveBeenCalledWith('shift-7', {
        user_id: 'm-3',
        position: 'volunteer',
        outreach_role: 'educator',
      })
    );
    expect(getVolunteerSeats).toHaveBeenCalledTimes(2);
  });

  it('does not offer a member the sheet cannot seat', async () => {
    granted.current = ['scheduling.assign'];
    const user = userEvent.setup();
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    await user.click(await screen.findByRole('button', { name: 'Assign someone as Educator' }));
    const picker = screen.getByRole('combobox', { name: 'Assign someone as Educator' });
    expect(within(picker).getByRole('option', { name: 'Lee Park' })).toBeInTheDocument();
    expect(within(picker).queryByRole('option', { name: 'Sam Suspended' })).not.toBeInTheDocument();
  });

  it('offers "Assign someone" to the sheet-only grant the outreach manager holds', async () => {
    granted.current = ['scheduling.assign_outreach'];
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);
    expect(await screen.findByRole('button', { name: 'Assign someone as Educator' })).toBeInTheDocument();
  });

  describe('the waiting list', () => {
    const full = (overrides: Partial<EventVolunteerSeatBoard> = {}) =>
      board({
        seats: [{ role: 'educator', label: 'Educator', member_name: 'Pat Doe', is_me: false }],
        waitable_roles: [{ role: 'educator', label: 'Educator' }],
        waitlist: [],
        ...overrides,
      });

    it('lets a member with no seat wait for a role the server says can be waited for', async () => {
      const user = userEvent.setup();
      getVolunteerSeats
        .mockResolvedValueOnce(full())
        .mockResolvedValueOnce(
          full({ waitlist: [{ role: 'educator', label: 'Educator', member_name: 'Lee Park', is_me: true }] })
        );
      renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

      await user.click(await screen.findByRole('button', { name: 'Wait for Educator' }));

      await waitFor(() => expect(joinSheetWaitlist).toHaveBeenCalledWith('shift-7', 'educator'));
      expect(await screen.findByText(/You are number 1 in line for Educator/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Wait for Educator' })).not.toBeInTheDocument();
    });

    it('lists who is waiting in the order the server gives, and the member their place', async () => {
      getVolunteerSeats.mockResolvedValue(
        full({
          waitlist: [
            { role: 'educator', label: 'Educator', member_name: 'Sam Ortiz', is_me: false },
            { role: 'greeter', label: 'Greeter', member_name: 'Ana Ruiz', is_me: false },
            { role: 'educator', label: 'Educator', member_name: 'Lee Park', is_me: true },
          ],
        })
      );
      renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

      const names = (await screen.findAllByRole('listitem')).map((item) => item.textContent);
      expect(names.filter((name) => /Sam Ortiz|Ana Ruiz|Lee Park/.test(name ?? ''))).toEqual([
        expect.stringContaining('Sam Ortiz'),
        expect.stringContaining('Ana Ruiz'),
        expect.stringContaining('Lee Park'),
      ]);
      // Second among those waiting for Educator, not third on the whole list.
      expect(screen.getByText(/You are number 2 in line for Educator/)).toBeInTheDocument();
    });

    it('lets a waiting member leave the list', async () => {
      const user = userEvent.setup();
      getVolunteerSeats
        .mockResolvedValueOnce(
          full({ waitlist: [{ role: 'educator', label: 'Educator', member_name: 'Lee Park', is_me: true }] })
        )
        .mockResolvedValueOnce(full());
      renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

      await user.click(await screen.findByRole('button', { name: 'Leave the waiting list' }));

      await waitFor(() => expect(leaveSheetWaitlist).toHaveBeenCalledWith('shift-7'));
      expect(await screen.findByRole('button', { name: 'Wait for Educator' })).toBeInTheDocument();
    });

    it('offers no waiting to a member who holds a seat, or once the event is over', async () => {
      getVolunteerSeats.mockResolvedValue(
        full({
          seats: [{ role: 'educator', label: 'Educator', member_name: 'Lee Park', is_me: true }],
          signed_up: true,
        })
      );
      const { unmount } = renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);
      expect(await screen.findByText('Lee Park')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Wait for Educator' })).not.toBeInTheDocument();
      unmount();

      getVolunteerSeats.mockResolvedValue(full());
      renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast />);
      expect(await screen.findByText('Pat Doe')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Wait for Educator' })).not.toBeInTheDocument();
    });

    it('offers no waiting once the server says none can be joined, as after signups close', async () => {
      getVolunteerSeats.mockResolvedValue(full({ waitable_roles: [] }));
      renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);
      expect(await screen.findByText('Pat Doe')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Wait for/ })).not.toBeInTheDocument();
    });

    it('does not offer a direct signup for an open seat promised to someone waiting', async () => {
      getVolunteerSeats.mockResolvedValue(
        full({
          seats: [
            { role: 'educator', label: 'Educator', member_name: null, is_me: false },
            { role: 'greeter', label: 'Greeter', member_name: null, is_me: false },
          ],
          waitlist: [{ role: 'educator', label: 'Educator', member_name: 'Sam Ortiz', is_me: false }],
        })
      );
      renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

      expect(await screen.findByRole('button', { name: 'Sign myself up as Greeter' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Sign myself up as Educator' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Wait for Educator' })).toBeInTheDocument();
    });

    it('shows no waiting list on a sheet with open seats and nobody waiting', async () => {
      renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);
      expect(await screen.findByText('Gabriel Spiro')).toBeInTheDocument();
      expect(screen.queryByText('Waiting list')).not.toBeInTheDocument();
    });
  });
});

describe('EventVolunteerSignupCard once signups have closed', () => {
  it('says why instead of offering a seat the server would refuse', async () => {
    granted.current = [];
    getVolunteerSeats.mockReset();
    getVolunteerSeats.mockResolvedValue(
      board({ signup_closed_reason: 'This event has already started. Ask a duty officer to add you.' })
    );
    renderWithRouter(<EventVolunteerSignupCard eventId="ev-1" isPast={false} />);

    expect(await screen.findByText(/has already started/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign myself up/ })).not.toBeInTheDocument();
  });
});
