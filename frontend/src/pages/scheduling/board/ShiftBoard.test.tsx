const mockGetMonth = vi.fn();
const mockGetWeek = vi.fn();
const mockSignup = vi.fn();
const mockEligible = vi.fn();
const mockMyOffers = vi.fn();
const mockRespond = vi.fn();
const mockCancelSwap = vi.fn();
const mockGetShifts = vi.fn();
const mockTimeOff = vi.fn();
const mockOrgSettings = vi.fn();
const mockMyLeaves = vi.fn();
const mockOutreach = vi.fn();
const mockCheckPermission = vi.fn();

vi.mock('../../../modules/scheduling', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('../../../modules/scheduling');
  return {
    ...actual,
    schedulingService: {
      getMonthCalendar: (...args: unknown[]) => mockGetMonth(...args) as unknown,
      getWeekCalendar: (...args: unknown[]) => mockGetWeek(...args) as unknown,
      signupForShift: (...args: unknown[]) => mockSignup(...args) as unknown,
      getEligiblePositionsBulk: (...args: unknown[]) => mockEligible(...args) as unknown,
      getMySwapRequests: (...args: unknown[]) => mockMyOffers(...args) as unknown,
      respondToSwapOffer: (...args: unknown[]) => mockRespond(...args) as unknown,
      cancelSwapRequest: (...args: unknown[]) => mockCancelSwap(...args) as unknown,
      getShifts: (...args: unknown[]) => mockGetShifts(...args) as unknown,
      getApprovedTimeOffFor: (...args: unknown[]) => mockTimeOff(...args) as unknown,
      getCalendarFeed: () => Promise.resolve({ token: 't', feed_path: '/feed' }),
    },
  };
});

vi.mock('../../../services/api', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('../../../services/api');
  return {
    ...actual,
    organizationService: {
      getSettings: (...args: unknown[]) => mockOrgSettings(...args) as unknown,
    },
    memberStatusService: {
      getMyLeaves: (...args: unknown[]) => mockMyLeaves(...args) as unknown,
    },
    apparatusEventService: {
      getCalendar: (...args: unknown[]) => mockOutreach(...args) as unknown,
    },
  };
});

vi.mock('../../../stores/authStore', () => {
  const state = () => ({
    user: { id: 'me-1', full_name: 'Sam Poe', timezone: 'America/New_York' },
    checkPermission: (permission: string) => mockCheckPermission(permission) as boolean,
  });
  // Callable and carrying getState, as the real store is: consumers that read
  // it outside React (the org-scoped scheduling settings cache) use the latter.
  return {
    useAuthStore: Object.assign(
      (selector?: (s: unknown) => unknown) => {
        const s = state();
        return selector ? selector(s) : s;
      },
      { getState: state }
    ),
  };
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import type { ShiftRecord } from '../../../modules/scheduling';
import ShiftBoard from './ShiftBoard';

const ME = 'me-1';

// The board reads "today" from the clock, so the fixture month is pinned to a
// fake one — otherwise every past-day assertion would rot within the month.
const NOW = new Date(2026, 7, 20, 9, 0, 0);

const shift = (overrides: Partial<ShiftRecord>): ShiftRecord => ({
  id: 's1',
  organization_id: 'org',
  shift_date: '2026-08-25',
  start_time: '2026-08-25T10:00:00Z',
  end_time: '2026-08-25T22:00:00Z',
  positions: [
    { position: 'officer', required: true },
    { position: 'driver', required: true },
    { position: 'firefighter', required: true },
    { position: 'firefighter', required: true },
  ],
  attendee_count: 0,
  call_count: 0,
  is_finalized: false,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
  roster: [],
  ...overrides,
});

const SHORT_DAY = shift({ id: 'day-25', shift_date: '2026-08-25', attendee_count: 2 });
const MINE = shift({
  id: 'mine-26',
  shift_date: '2026-08-26',
  attendee_count: 4,
  roster: [
    { assignment_id: 'a1', user_id: ME, user_name: 'Sam Poe', position: 'driver', status: 'assigned' },
    { assignment_id: 'a2', user_id: 'u2', user_name: 'Dana Ruiz', position: 'officer', status: 'assigned' },
    { assignment_id: 'a3', user_id: 'u3', user_name: 'A B', position: 'firefighter', status: 'assigned' },
    { assignment_id: 'a4', user_id: 'u4', user_name: 'C D', position: 'firefighter', status: 'assigned' },
  ],
});

/** The desktop grid. The phone grid is in the document too — only CSS hides
 *  it — so every cell query has to say which calendar it means. */
const grid = () => within(screen.getByRole('grid', { name: 'Month calendar' }));

/**
 * The desktop panel and the phone sheet are both in the DOM under jsdom, and
 * each puts the day's shift count in the line under its heading. Requiring one
 * count per heading fails when either surface names the day but still shows
 * "No shifts scheduled".
 */
const expectDayShowsOneShift = async (dayHeading: string) => {
  const headings = await screen.findAllByRole('heading', { name: dayHeading });
  expect(headings).toHaveLength(2);
  expect(screen.getAllByText(/^1 shift\b/)).toHaveLength(headings.length);
};

const renderBoard = (props: Partial<React.ComponentProps<typeof ShiftBoard>> = {}) =>
  render(
    <ShiftBoard
      view="month"
      visibleDate={new Date(2026, 7, 15)}
      onVisibleDateChange={vi.fn()}
      onViewChange={vi.fn()}
      {...props}
    />
  );

function NavigableBoard({ view: initialView, start }: { view: 'month' | 'week'; start: Date }) {
  const [view, setView] = useState(initialView);
  const [visibleDate, setVisibleDate] = useState(start);
  return (
    <ShiftBoard view={view} visibleDate={visibleDate} onVisibleDateChange={setVisibleDate} onViewChange={setView} />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // Only Date is faked: timers and microtasks must keep running normally or
  // userEvent's click sequence never settles.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  mockGetMonth.mockResolvedValue([SHORT_DAY, MINE]);
  mockOutreach.mockReset();
  mockOutreach.mockResolvedValue([]);
  mockCheckPermission.mockReset();
  mockCheckPermission.mockReturnValue(true);
  mockGetWeek.mockResolvedValue([]);
  mockSignup.mockResolvedValue({ id: 'a9' });
  mockEligible.mockResolvedValue({ 'day-25': ['firefighter', 'driver'], 'mine-26': ['firefighter'] });
  mockMyOffers.mockResolvedValue([]);
  mockRespond.mockResolvedValue({ id: 'sw1' });
  mockCancelSwap.mockResolvedValue(undefined);
  // Reset, not just cleared: a later-shift hint queued by one test must not
  // reach the empty month of the next.
  mockGetShifts.mockReset();
  mockGetShifts.mockResolvedValue({ shifts: [], total: 0, skip: 0, limit: 1 });
  mockTimeOff.mockReset();
  mockTimeOff.mockResolvedValue([]);
  mockMyLeaves.mockReset();
  mockMyLeaves.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ShiftBoard when the seat lookup fails', () => {
  beforeEach(() => {
    mockEligible.mockReset();
    mockEligible.mockResolvedValue({ 'day-25': ['firefighter'] });
  });

  // The failure was kept as "no seats" for the rest of the visit.
  it('says so, and offers the seat once the retry answers', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/Nothing on the roster|1 shift\b/);
    mockEligible.mockRejectedValueOnce(new Error('Server error'));
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    const retry = await screen.findAllByRole('button', { name: 'Try again' });
    expect(screen.queryByText(/You are not cleared for any seat/)).not.toBeInTheDocument();
    await user.click(retry[0] as HTMLElement);
    expect(await screen.findAllByRole('button', { name: /Take a seat on this shift/ })).not.toHaveLength(0);
  });
});

describe('ShiftBoard', () => {
  it('loads the visible month once, roster included', async () => {
    renderBoard();
    await waitFor(() => expect(mockGetMonth).toHaveBeenCalledWith(2026, 8, undefined));
    expect(mockGetMonth).toHaveBeenCalledTimes(1);
  });

  it('counts the month’s open seats where the eye lands first', async () => {
    renderBoard();
    // Two open on the 25th, none on the shift the member already holds.
    expect(await screen.findByTestId('month-open-seats')).toHaveTextContent('2 open seats this month');
  });

  it('colours a cell "yours" ahead of its staffing', async () => {
    renderBoard();
    await screen.findByText(/open seats this month/i);
    expect(grid().getAllByText(/You \+ 3\/4/).length).toBeGreaterThan(0);
  });

  it('shows the selected day’s crew without another request', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    mockGetMonth.mockClear();

    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect((await screen.findAllByText('2 of 4 seats open')).length).toBeGreaterThan(0);
    expect(mockGetMonth).not.toHaveBeenCalled();
  });

  it('shows the same weekday and its shifts after advancing and going back a week', async () => {
    mockGetWeek.mockImplementation((start: string) =>
      Promise.resolve([shift({ id: start, shift_date: start === '2026-12-06' ? '2026-12-09' : '2026-12-16' })])
    );
    render(<NavigableBoard view="week" start={new Date(2026, 11, 6)} />);
    const user = userEvent.setup();

    await screen.findByText(/open seats this week/i);
    await user.click(grid().getByRole('gridcell', { name: /Wednesday, December 9/ }));
    expect(screen.getAllByRole('heading', { name: 'Wednesday, December 9' })).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Next week' }));

    await expectDayShowsOneShift('Wednesday, December 16');
    expect(mockGetWeek).toHaveBeenCalledWith('2026-12-13', undefined);

    await user.click(screen.getByRole('button', { name: 'Previous week' }));
    await expectDayShowsOneShift('Wednesday, December 9');
  });

  it('shows the selected day and its shifts when a week crosses into the next month', async () => {
    const septemberShift = shift({ id: 'sep-01', shift_date: '2026-09-01' });
    mockGetWeek.mockImplementation((start: string) =>
      Promise.resolve(start === '2026-08-30' ? [septemberShift] : [SHORT_DAY])
    );
    mockGetMonth.mockImplementation((_year: number, month: number) =>
      Promise.resolve(month === 9 ? [septemberShift] : [SHORT_DAY])
    );
    render(<NavigableBoard view="week" start={new Date(2026, 7, 23)} />);
    const user = userEvent.setup();

    await screen.findByText(/open seats this week/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));
    await user.click(screen.getByRole('button', { name: 'Next week' }));
    const dayHeading = 'Tuesday, September 1';
    await expectDayShowsOneShift(dayHeading);

    await user.click(screen.getByRole('tab', { name: 'Month' }));

    await screen.findByText(/open seats this month/i);
    await expectDayShowsOneShift(dayHeading);
    expect(mockGetMonth).toHaveBeenCalledWith(2026, 9, undefined);
  });

  it('opens a link to another month on the day in the link, not on today', async () => {
    // Today (20 August) is not in April, so a panel left on it reads "No
    // shifts scheduled" beside a month full of them.
    mockGetMonth.mockResolvedValue([shift({ id: 'apr-01', shift_date: '2027-04-01' })]);
    renderBoard({ visibleDate: new Date(2027, 3, 1, 12) });

    await screen.findByText(/open seats this month/i);
    // Only the desktop panel names the day until one is tapped.
    expect(await screen.findByRole('heading', { name: 'Thursday, April 1' })).toBeInTheDocument();
    expect(screen.getByText(/^1 shift\b/)).toBeInTheDocument();
  });

  it('opens a link to another week on the day in the link, not on today', async () => {
    mockGetWeek.mockResolvedValue([shift({ id: 'apr-08', shift_date: '2027-04-08' })]);
    renderBoard({ view: 'week', visibleDate: new Date(2027, 3, 8, 12) });

    await screen.findByText(/open seats this week/i);
    // Only the desktop panel names the day until one is tapped.
    expect(await screen.findByRole('heading', { name: 'Thursday, April 8' })).toBeInTheDocument();
    expect(screen.getByText(/^1 shift\b/)).toBeInTheDocument();
  });

  it('keeps today selected when the link is to the month today is in', async () => {
    mockGetMonth.mockResolvedValue([shift({ id: 'aug-20', shift_date: '2026-08-20' })]);
    renderBoard({ visibleDate: new Date(2026, 7, 3, 12) });

    await screen.findByText(/open seats this month/i);
    // Only the desktop panel names the day until one is tapped.
    expect(await screen.findByRole('heading', { name: 'Thursday, August 20' })).toBeInTheDocument();
    expect(screen.getByText(/^1 shift\b/)).toBeInTheDocument();
  });

  it('selects the last day when paging into a shorter month', async () => {
    mockGetMonth.mockImplementation((_year: number, month: number) =>
      Promise.resolve([shift({ shift_date: month === 8 ? '2026-08-31' : '2026-09-30' })])
    );
    render(<NavigableBoard view="month" start={new Date(2026, 7, 31)} />);
    const user = userEvent.setup();

    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Monday, August 31/ }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));

    await expectDayShowsOneShift('Wednesday, September 30');
    expect(mockGetMonth).toHaveBeenCalledWith(2026, 9, undefined);
  });

  it('claims a seat and re-reads the roster from the server', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    const claimed = shift({ ...SHORT_DAY, attendee_count: 3 });
    mockGetMonth.mockResolvedValue([claimed, MINE]);

    const [claimButton] = await screen.findAllByRole('button', { name: /take a seat on this shift/i });
    await user.click(claimButton as HTMLElement);

    // The first open seat the member is cleared for, in the shift's own seat
    // order — driver before firefighter, because that is the order the crew is
    // built in and the seat the department most needs filled.
    await waitFor(() => expect(mockSignup).toHaveBeenCalledWith('day-25', { position: 'driver' }));
    await waitFor(() => expect(mockGetMonth).toHaveBeenCalledTimes(2));
  });

  it('puts the seat back when the claim is refused', async () => {
    const user = userEvent.setup();
    mockSignup.mockRejectedValue(new Error('Seat taken'));
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    const [claimButton] = await screen.findAllByRole('button', { name: /take a seat on this shift/i });
    await user.click(claimButton as HTMLElement);

    await waitFor(() => expect(mockSignup).toHaveBeenCalled());
    // The optimistic seat is rolled back, so the badge reads what it did before.
    expect((await screen.findAllByText('2 of 4 seats open')).length).toBeGreaterThan(0);
  });

  it('dims rather than removes when a filter is applied', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);

    await user.click(screen.getByRole('button', { name: 'My shifts' }));

    // The month keeps its shape: the 25th is still there, just dimmed.
    const cell = grid().getByRole('gridcell', { name: /Tuesday, August 25/ });
    expect(cell).toBeInTheDocument();
    expect(cell.className).toContain('opacity-35');
    expect(grid().getByRole('gridcell', { name: /Wednesday, August 26/ }).className).not.toContain('opacity-35');
  });

  it('offers a way to start when the range is empty', async () => {
    mockGetMonth.mockResolvedValue([]);
    render(
      <ShiftBoard
        view="month"
        visibleDate={new Date(2026, 7, 15)}
        onVisibleDateChange={vi.fn()}
        onViewChange={vi.fn()}
        emptyAction={<button type="button">Create the first shift</button>}
      />
    );
    expect(await screen.findByRole('button', { name: /create the first shift/i })).toBeInTheDocument();
    expect(screen.queryByText(/Your scheduling officer has not published/)).not.toBeInTheDocument();
  });

  it('tells a member nothing is published yet when the range is empty', async () => {
    mockGetMonth.mockResolvedValue([]);
    renderBoard();
    expect(await screen.findByText('Nothing is scheduled for this month yet.')).toBeInTheDocument();
    expect(screen.getByText(/Your scheduling officer has not published shifts for these dates/)).toBeInTheDocument();
  });

  it('points an empty range at the next shift on the schedule', async () => {
    mockGetMonth.mockResolvedValue([]);
    mockGetShifts.mockResolvedValue({
      shifts: [shift({ id: 'next', shift_date: '2026-09-07' })],
      total: 1,
      skip: 0,
      limit: 1,
    });
    const onVisibleDateChange = vi.fn();
    renderBoard({ onVisibleDateChange });

    expect(await screen.findByText(/The next shift on the schedule is on Mon, Sep 7/)).toBeInTheDocument();
    // Asked from the day after the month the board fetched, not from today.
    expect(mockGetShifts).toHaveBeenCalledWith({ start_date: '2026-09-01', limit: 10 });
    expect(screen.queryByText(/Your scheduling officer has not published/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Go to the next shift' }));
    const moved = onVisibleDateChange.mock.calls[0]?.[0] as Date | undefined;
    expect(moved?.getFullYear()).toBe(2026);
    expect(moved?.getMonth()).toBe(8);
    expect(moved?.getDate()).toBe(7);
  });

  it("keeps the officer's create action beside the next-shift link", async () => {
    mockGetMonth.mockResolvedValue([]);
    mockGetShifts.mockResolvedValue({
      shifts: [shift({ id: 'next', shift_date: '2026-09-07' })],
      total: 1,
      skip: 0,
      limit: 1,
    });
    renderBoard({ emptyAction: <button type="button">Create a shift</button> });

    expect(await screen.findByRole('button', { name: 'Go to the next shift' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create a shift' })).toBeInTheDocument();
  });

  it('asks a week view from the day after its Saturday', async () => {
    mockGetWeek.mockResolvedValue([]);
    renderBoard({ view: 'week', visibleDate: new Date(2026, 7, 20) });

    await waitFor(() => expect(mockGetShifts).toHaveBeenCalledWith({ start_date: '2026-08-23', limit: 10 }));
  });

  it('does not look for a later shift when the range has some', async () => {
    renderBoard();
    expect(await screen.findByTestId('month-open-seats')).toHaveTextContent('2 open seats this month');
    expect(mockGetShifts).not.toHaveBeenCalled();
  });

  it('surfaces a failed load instead of showing an empty month', async () => {
    mockGetMonth.mockRejectedValue(new Error('offline'));
    renderBoard();
    // The reason reaches the member rather than presenting as an empty month.
    expect(await screen.findByText('offline')).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is scheduled/)).not.toBeInTheDocument();
  });
});

describe('offers waiting on the member', () => {
  const OFFER = {
    id: 'sw1',
    offering_shift_id: 'day-25',
    requesting_user_id: 'u2',
    requesting_user_name: 'Dana Ruiz',
    target_user_id: ME,
    status: 'pending',
    created_at: '2026-08-20T00:00:00Z',
  };

  it('surfaces an offer on the day it belongs to', async () => {
    const user = userEvent.setup();
    mockMyOffers.mockResolvedValue([OFFER]);
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect((await screen.findAllByText(/Dana Ruiz offered you this seat/i)).length).toBeGreaterThan(0);
  });

  // An exchange is answered on the Requests tab: "Take the shift" would hide
  // that the member gives one of their own in return.
  it('leaves an exchange asked of the member off the seat list', async () => {
    const user = userEvent.setup();
    mockMyOffers.mockResolvedValue([{ ...OFFER, requesting_shift_id: 'shift-mine' }]);
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    await screen.findAllByRole('button', { name: /take a seat on this shift/i });
    expect(screen.queryByText(/offered you this seat/i)).not.toBeInTheDocument();
  });

  it('accepts through the member path, then re-reads the roster', async () => {
    const user = userEvent.setup();
    mockMyOffers.mockResolvedValue([OFFER]);
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    const [accept] = await screen.findAllByRole('button', { name: /take the shift/i });
    mockMyOffers.mockResolvedValue([]);
    await user.click(accept as HTMLElement);

    await waitFor(() => expect(mockRespond).toHaveBeenCalledWith('sw1', true));
    await waitFor(() => expect(mockGetMonth).toHaveBeenCalledTimes(2));
  });

  it('declines without touching the roster call', async () => {
    const user = userEvent.setup();
    mockMyOffers.mockResolvedValue([OFFER]);
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    const [decline] = await screen.findAllByRole('button', { name: /^decline$/i });
    await user.click(decline as HTMLElement);
    await waitFor(() => expect(mockRespond).toHaveBeenCalledWith('sw1', false));
  });

  it('keeps the board usable when the offer list cannot be loaded', async () => {
    // Non-critical: the banners just do not appear, and the roster below them
    // is still correct.
    mockMyOffers.mockRejectedValue(new Error('offline'));
    renderBoard();
    expect(await screen.findByTestId('month-open-seats')).toHaveTextContent('2 open seats this month');
  });
});

describe('a day the member has off', () => {
  const DAY_OFF = {
    id: 't1',
    start_date: '2026-08-24',
    end_date: '2026-08-25',
    status: 'approved',
    created_at: '2026-08-10T00:00:00Z',
  };

  beforeEach(() => {
    mockTimeOff.mockReset();
    mockTimeOff.mockResolvedValue([DAY_OFF]);
  });

  it("asks for the member's own approved time off with the month", async () => {
    renderBoard();
    await waitFor(() => expect(mockTimeOff).toHaveBeenCalledWith(ME, undefined));
  });

  it('does not offer a seat on a day off, and says why', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect((await screen.findAllByText('You have approved time off on this day.')).length).toBeGreaterThan(0);
    // Eligibility has answered — the driver and firefighter seats would be
    // takeable — so the absent buttons are the time off, not a lookup pending.
    await waitFor(() => expect(mockEligible).toHaveBeenCalled());
    expect(screen.queryAllByRole('button', { name: /take a seat on this shift/i })).toHaveLength(0);
    expect(screen.queryAllByRole('button', { name: /^Take the .* seat on this shift$/ })).toHaveLength(0);
    expect(
      screen.getAllByRole('button', { name: 'Driver/Operator seat — You have approved time off on this day.' })[0]
    ).toBeDisabled();
    expect(mockSignup).not.toHaveBeenCalled();
  });

  it('still offers seats on a day the time off does not cover', async () => {
    mockTimeOff.mockResolvedValue([{ ...DAY_OFF, start_date: '2026-08-01', end_date: '2026-08-24' }]);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect((await screen.findAllByRole('button', { name: /take a seat on this shift/i })).length).toBeGreaterThan(0);
  });

  it('withholds "Take the shift" on an offer for a day off, but still lets them decline', async () => {
    mockMyOffers.mockResolvedValue([
      {
        id: 'sw1',
        offering_shift_id: 'day-25',
        requesting_user_id: 'u2',
        requesting_user_name: 'Dana Ruiz',
        target_user_id: ME,
        status: 'pending',
        created_at: '2026-08-20T00:00:00Z',
      },
    ]);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect((await screen.findAllByText(/Dana Ruiz offered you this seat/i)).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('button', { name: /take the shift/i })).toHaveLength(0);
    const [decline] = screen.getAllByRole('button', { name: /^decline$/i });
    await user.click(decline as HTMLElement);
    await waitFor(() => expect(mockRespond).toHaveBeenCalledWith('sw1', false));
  });

  it('keeps the board usable when the time off cannot be loaded', async () => {
    mockTimeOff.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderBoard();
    expect(await screen.findByTestId('month-open-seats')).toHaveTextContent('2 open seats this month');
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));
    expect((await screen.findAllByRole('button', { name: /take a seat on this shift/i })).length).toBeGreaterThan(0);
  });
});

describe('a day the member is on leave', () => {
  const LEAVE = {
    id: 'l1',
    organization_id: 'org',
    user_id: ME,
    leave_type: 'leave_of_absence',
    reason: null,
    start_date: '2026-08-20',
    end_date: '2026-08-25',
    granted_by: null,
    granted_at: null,
    active: true,
    exempt_from_training_waiver: false,
    linked_training_waiver_id: null,
    created_at: null,
    updated_at: null,
  };

  beforeEach(() => {
    mockMyLeaves.mockReset();
    mockMyLeaves.mockResolvedValue([LEAVE]);
    mockOrgSettings.mockReset();
    mockOrgSettings.mockResolvedValue({
      clearance: { stops: { on_leave: { shift_signup: true, events: false } } },
    });
  });

  it("asks for the member's own leaves with the month", async () => {
    renderBoard();
    await waitFor(() => expect(mockMyLeaves).toHaveBeenCalledWith(undefined));
  });

  // Owner decision 2026-12-27, replacing 2026-12-01: no signup inside the leave.
  it('offers no seat on a day of leave, and says why', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect(
      (
        await screen.findAllByText(
          'You are on a leave of absence on this day. You can sign up for shifts before or after your leave.'
        )
      ).length
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /take a seat on this shift/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/You can still sign up/)).not.toBeInTheDocument();
  });

  it('offers the seat, with a note, where the department allows sign-up during a leave', async () => {
    mockOrgSettings.mockResolvedValue({
      clearance: { stops: { on_leave: { shift_signup: false, events: false } } },
    });
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect((await screen.findAllByRole('button', { name: /take a seat on this shift/i })).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/You can still sign up/).length).toBeGreaterThan(0);
  });

  it('treats a leave with no end date as covering every day from its start', async () => {
    mockMyLeaves.mockResolvedValue([{ ...LEAVE, start_date: '2026-08-25', end_date: null }]);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect(
      (await screen.findAllByText(/You can sign up for shifts before or after your leave/)).length
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /take a seat on this shift/i })).not.toBeInTheDocument();
  });

  it('offers seats again once the leave has ended', async () => {
    mockMyLeaves.mockResolvedValue([{ ...LEAVE, end_date: '2026-08-24' }]);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect((await screen.findAllByRole('button', { name: /take a seat on this shift/i })).length).toBeGreaterThan(0);
    expect(screen.queryByText(/You are on a leave of absence/)).not.toBeInTheDocument();
  });

  it('keeps the board usable when the leaves cannot be loaded', async () => {
    mockMyLeaves.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderBoard();
    expect(await screen.findByTestId('month-open-seats')).toHaveTextContent('2 open seats this month');
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));
    expect((await screen.findAllByRole('button', { name: /take a seat on this shift/i })).length).toBeGreaterThan(0);
  });
});

describe('asking about eligibility', () => {
  it('asks once for the whole day rather than once per shift', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    mockEligible.mockClear();

    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    await waitFor(() => expect(mockEligible).toHaveBeenCalledWith(['day-25']));
    expect(mockEligible).toHaveBeenCalledTimes(1);
  });

  it('does not re-ask for a day it already answered', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));
    await waitFor(() => expect(mockEligible).toHaveBeenCalled());
    mockEligible.mockClear();

    await user.click(grid().getByRole('gridcell', { name: /Wednesday, August 26/ }));
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    // Only the newly-seen day is asked about.
    expect(mockEligible).toHaveBeenCalledTimes(1);
    expect(mockEligible).toHaveBeenCalledWith(['mine-26']);
  });
});

describe('the quiet refresh', () => {
  it('re-reads when the board regains focus', async () => {
    // Two members working the same day otherwise see each other's claims only
    // after navigating: a board left open all morning shows breakfast's counts.
    renderBoard();
    await screen.findByText(/open seats this month/i);
    mockGetMonth.mockClear();

    window.dispatchEvent(new Event('focus'));

    await waitFor(() => expect(mockGetMonth).toHaveBeenCalledTimes(1));
  });

  it('holds off while a claim is in flight', async () => {
    // Pulling the roster out from under a decision being made on it is worse
    // than showing it a minute late.
    const user = userEvent.setup();
    let release: (() => void) | undefined;
    mockSignup.mockImplementation(() => new Promise<void>((resolve) => (release = resolve)));

    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));
    const [claim] = await screen.findAllByRole('button', { name: /take a seat on this shift/i });
    await user.click(claim as HTMLElement);

    mockGetMonth.mockClear();
    window.dispatchEvent(new Event('focus'));
    expect(mockGetMonth).not.toHaveBeenCalled();

    release?.();
  });

  it('leaves the last good data on screen when a background read fails', async () => {
    renderBoard();
    await screen.findByTestId('month-open-seats');
    mockGetMonth.mockRejectedValue(new Error('offline'));

    window.dispatchEvent(new Event('focus'));

    // No error banner: the member did not ask for this read, and a failed
    // poll is not news.
    await waitFor(() => expect(mockGetMonth).toHaveBeenCalled());
    expect(screen.queryByText('offline')).not.toBeInTheDocument();
    expect(screen.getByTestId('month-open-seats')).toHaveTextContent('2 open seats this month');
  });
});

describe("the way into a shift's full detail", () => {
  it('opens the detail panel for a shift the member is not on', async () => {
    // Claiming and giving up a seat are the board's own actions. Everything
    // else an officer does to a shift — editing it, managing attendance,
    // finalizing it — lives in the detail panel, and a fully staffed shift
    // they are not assigned to appears in no other list on the page.
    const user = userEvent.setup();
    const onViewShift = vi.fn();
    renderBoard({ onViewShift });
    await screen.findByText(/open seats this month/i);

    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));
    // The desktop panel and the phone sheet both render — only CSS hides one
    // — so the link exists twice and either copy is the same action.
    const [firstLink] = await screen.findAllByRole('button', { name: /shift details/i });
    expect(firstLink).toBeDefined();
    await user.click(firstLink as HTMLElement);

    expect(onViewShift).toHaveBeenCalledWith(expect.objectContaining({ id: 'day-25' }));
  });

  it('shows no details link when the page wires no handler', async () => {
    // A visible control that does nothing reads as a broken page.
    const user = userEvent.setup();
    renderBoard();
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));

    expect(screen.queryAllByRole('button', { name: /shift details/i })).toHaveLength(0);
  });
});

describe("the board's today", () => {
  const todayCell = () =>
    grid()
      .getAllByRole('gridcell')
      .find((cell) => cell.getAttribute('aria-current') === 'date');

  it("is the department's calendar day, not the browser's", async () => {
    // 02:00 UTC on the 21st is 22:00 on the 20th in New York, the
    // department's timezone. The test browser runs in UTC.
    vi.setSystemTime(new Date('2026-08-21T02:00:00Z'));
    renderBoard();
    await screen.findByText(/open seats this month/i);
    expect(todayCell()).toHaveAccessibleName(/Thursday, August 20/);
  });

  // App-review SCH3-F10: the Today button read the browser's clock, so near
  // midnight it jumped to a different day from the one the board rings.
  it("takes the Today button to the department's day", async () => {
    vi.setSystemTime(new Date('2026-08-21T02:00:00Z'));
    const onVisibleDateChange = vi.fn();
    const user = userEvent.setup();
    renderBoard({ onVisibleDateChange });
    await screen.findByText(/open seats this month/i);

    await user.click(screen.getByRole('button', { name: 'Today' }));

    const calls = onVisibleDateChange.mock.calls;
    const day = calls[calls.length - 1]?.[0] as Date | undefined;
    expect(day?.getDate()).toBe(20);
  });

  it('moves on to the next day while the board stays open', async () => {
    // The clock ticks on a shared 30-second interval, so this test fakes it.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-08-20T13:00:00Z'));
    renderBoard();
    await screen.findByText(/open seats this month/i);
    expect(todayCell()).toHaveAccessibleName(/Thursday, August 20/);

    act(() => {
      vi.setSystemTime(new Date('2026-08-21T13:00:00Z'));
      vi.advanceTimersByTime(30_000);
    });

    expect(todayCell()).toHaveAccessibleName(/Friday, August 21/);
  });

  // The member's own shift, 10:00–22:00 UTC on the 26th.
  const MINE_TIMED = shift({ ...MINE, start_time: '2026-08-26T10:00:00Z', end_time: '2026-08-26T22:00:00Z' });

  it('does not offer a shift that has already ended as the next one', async () => {
    // At 23:30 UTC it is over, though it is still the 26th in New York.
    vi.setSystemTime(new Date('2026-08-26T23:30:00Z'));
    mockGetMonth.mockResolvedValue([SHORT_DAY, MINE_TIMED]);
    renderBoard();
    await screen.findByText(/open seats this month/i);
    expect(screen.queryByText('Your next shift')).not.toBeInTheDocument();
  });

  it('still offers a shift that has not ended yet', async () => {
    vi.setSystemTime(new Date('2026-08-26T15:00:00Z'));
    mockGetMonth.mockResolvedValue([SHORT_DAY, MINE_TIMED]);
    renderBoard();
    await screen.findByText(/open seats this month/i);
    expect(screen.getByText('Your next shift')).toBeInTheDocument();
  });

  it('does not call a shift "next" from a month that does not contain today', async () => {
    // Paged to September with today in August: the shift on screen is not
    // the member's next one, since August is not loaded.
    const september = shift({
      ...MINE,
      id: 'mine-sep',
      shift_date: '2026-09-03',
      start_time: '2026-09-03T10:00:00Z',
      end_time: '2026-09-03T22:00:00Z',
    });
    mockGetMonth.mockResolvedValue([september]);
    renderBoard({ visibleDate: new Date(2026, 8, 15) });
    await screen.findByText(/open seats this month/i);
    expect(screen.queryByText('Your next shift')).not.toBeInTheDocument();
  });

  const LATE_SHORT = shift({
    id: 'day-31',
    shift_date: '2026-08-31',
    start_time: '2026-08-31T20:00:00Z',
    end_time: '2026-09-01T08:00:00Z',
    attendee_count: 1,
  });

  it('does not count "this week" from a month that holds only part of it', async () => {
    // Monday the 31st: this week runs Aug 30 – Sep 5, and only two of its days
    // are in the August fetch.
    vi.setSystemTime(new Date('2026-08-31T13:00:00Z'));
    mockGetMonth.mockResolvedValue([LATE_SHORT]);
    renderBoard();
    await screen.findByText(/open seats this month/i);
    expect(screen.queryByText(/this week still need people/)).not.toBeInTheDocument();
  });

  it('counts this week in a week view that covers all of it', async () => {
    vi.setSystemTime(new Date('2026-08-31T13:00:00Z'));
    mockGetWeek.mockResolvedValue([LATE_SHORT]);
    renderBoard({ view: 'week', visibleDate: new Date(2026, 7, 31) });
    expect(await screen.findByText('1 day this week still need people')).toBeInTheDocument();
  });

  it('skips a cancelled shift when pointing an empty range at the next one', async () => {
    mockGetMonth.mockResolvedValue([]);
    mockGetShifts.mockResolvedValue({
      shifts: [
        shift({ id: 'gone', shift_date: '2026-09-02', status: 'cancelled' }),
        shift({ id: 'next', shift_date: '2026-09-07' }),
      ],
      total: 2,
      skip: 0,
      limit: 10,
    });
    renderBoard();
    expect(await screen.findByText(/The next shift on the schedule is on Mon, Sep 7/)).toBeInTheDocument();
  });
});

describe('apparatus outreach on the board', () => {
  const SANTA = {
    event_id: 'night-1',
    title: 'Santamobile 2026',
    // 6 PM in New York on Aug 25 is already Aug 26 in UTC; the chip belongs
    // on the 25th, the department's day.
    start_datetime: '2026-08-25T22:00:00Z',
    end_datetime: '2026-08-26T01:30:00Z',
    unit_numbers: ['E1'],
    filled: 5,
    total: 7,
    is_mine: false,
  };

  it('draws a night as outreach, on its local day, apart from the shift counts', async () => {
    mockOutreach.mockResolvedValue([SANTA]);
    const user = userEvent.setup();
    // The outreach card links to the night, so this render needs a router.
    render(
      <MemoryRouter>
        <ShiftBoard
          view="month"
          visibleDate={new Date(2026, 7, 15)}
          onVisibleDateChange={vi.fn()}
          onViewChange={vi.fn()}
        />
      </MemoryRouter>
    );
    await screen.findByText(/open seats this month/i);

    const cell = await grid().findByRole('gridcell', { name: /Tuesday, August 25/ });
    expect(within(cell).getByText(/5\/7 Santamobile 2026/)).toBeInTheDocument();
    expect(cell).toHaveAccessibleName(/outreach event, not shifts/);
    // The shift's own open-seat count is unchanged by the outreach beside it.
    expect(cell).toHaveAccessibleName(/2 open seats/);

    await user.click(cell);
    // The desktop panel and the phone sheet are both in the document (only
    // CSS hides one), so every copy is checked.
    const cards = await screen.findAllByRole('region', { name: 'Outreach' });
    for (const card of cards) {
      expect(within(card).getByRole('link', { name: /Santamobile 2026/ })).toHaveAttribute('href', '/events/night-1');
    }
  });

  it('is not asked for by someone who cannot see events', async () => {
    mockCheckPermission.mockImplementation((permission: string) => permission !== 'events.view');
    renderBoard();
    await screen.findByText(/open seats this month/i);

    expect(mockOutreach).not.toHaveBeenCalled();
  });
});

// App-review SCH3-F3: whichever response arrived last was drawn, so two quick
// steps forward could leave one month's shifts under the next month's header.
describe('a slow answer for a month already left behind', () => {
  it('does not replace the month on screen', async () => {
    let answerAugust: (rows: ShiftRecord[]) => void = () => {};
    let answerSeptember: (rows: ShiftRecord[]) => void = () => {};
    mockGetMonth.mockReset();
    mockGetMonth.mockImplementation(
      (_year: number, month: number) =>
        new Promise<ShiftRecord[]>((resolve) => {
          if (month === 8) answerAugust = resolve;
          else answerSeptember = resolve;
        })
    );
    const { rerender } = renderBoard();
    await waitFor(() => expect(mockGetMonth).toHaveBeenCalledWith(2026, 8, undefined));
    rerender(
      <ShiftBoard
        view="month"
        visibleDate={new Date(2026, 8, 15)}
        onVisibleDateChange={vi.fn()}
        onViewChange={vi.fn()}
      />
    );
    await waitFor(() => expect(mockGetMonth).toHaveBeenCalledWith(2026, 9, undefined));

    await act(async () => {
      answerSeptember([shift({ id: 'sep-10', shift_date: '2026-09-10', attendee_count: 1 })]);
      await Promise.resolve();
    });
    expect(await screen.findByTestId('month-open-seats')).toHaveTextContent('3 open seats this month');
    await act(async () => {
      answerAugust([SHORT_DAY, MINE]);
      await Promise.resolve();
    });

    expect(screen.getByTestId('month-open-seats')).toHaveTextContent('3 open seats this month');
  });
});

describe('ShiftBoard opened by a dashboard staffing tile', () => {
  const PLATOON_A = shift({ id: 'pa', shift_date: '2026-08-25', platoon: 'A', attendee_count: 1 });
  const tileFilter = { platoon: 'A', horizonDays: 14 };

  it('counts and draws only the shifts that match', async () => {
    mockGetMonth.mockResolvedValue([SHORT_DAY, MINE, PLATOON_A]);
    renderBoard({ tileFilter });

    expect(await screen.findByTestId('month-open-seats')).toHaveTextContent('3 open seats this month');
    expect(grid().queryByText(/You \+ 3\/4/)).not.toBeInTheDocument();
  });

  it('says the filter is why a month with shifts looks empty', async () => {
    renderBoard({ tileFilter, emptyAction: <button type="button">Create the first shift</button> });

    expect(await screen.findByText(/No shifts this month match the filter/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is scheduled/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create the first shift' })).not.toBeInTheDocument();
  });

  it('keeps the shifts it hid through a claim', async () => {
    const user = userEvent.setup();
    mockGetMonth.mockResolvedValue([SHORT_DAY, MINE, PLATOON_A]);
    mockEligible.mockResolvedValue({ pa: ['firefighter'] });
    mockSignup.mockRejectedValue(new Error('Seat taken'));
    const { rerender } = renderBoard({ tileFilter });
    await screen.findByText(/open seats this month/i);
    await user.click(grid().getByRole('gridcell', { name: /Tuesday, August 25/ }));
    await user.click((await screen.findAllByRole('button', { name: /take a seat on this shift/i }))[0] as HTMLElement);
    await waitFor(() => expect(mockSignup).toHaveBeenCalled());

    rerender(
      <ShiftBoard
        view="month"
        visibleDate={new Date(2026, 7, 15)}
        onVisibleDateChange={vi.fn()}
        onViewChange={vi.fn()}
        tileFilter={null}
      />
    );
    await waitFor(() => expect(grid().getAllByText(/You \+ 3\/4/).length).toBeGreaterThan(0));
  });
});

describe('ShiftBoard on a rig that cannot respond', () => {
  const sentence = 'Engine 1 is Out of Service: pump leak';
  const down = shift({
    id: 'day-25',
    apparatus_unit_number: 'Engine 1',
    apparatus_unavailable: { status_name: 'Out of Service', since: null, reason: 'pump leak' },
  });

  it('marks the calendar chip and warns in the day panel', async () => {
    mockGetMonth.mockResolvedValue([down, MINE]);
    const user = userEvent.setup();
    renderBoard();
    await screen.findByTestId('month-open-seats');

    const cell = grid().getByRole('gridcell', { name: /Tuesday, August 25/ });
    expect(within(cell).getByRole('img', { name: sentence })).toBeInTheDocument();

    await user.click(cell);
    // The desktop day panel and the phone sheet are both in the document.
    const notes = await screen.findAllByRole('note');
    expect(notes).toHaveLength(2);
    for (const note of notes) expect(note).toHaveTextContent(sentence);
  });

  it('marks the next-shift card when that rig is down', async () => {
    const mineDown = { ...MINE, apparatus_unit_number: 'Engine 1', apparatus_unavailable: down.apparatus_unavailable };
    mockGetMonth.mockResolvedValue([mineDown]);
    renderBoard();

    await screen.findByText(/your next shift/i);
    // Two markers: the calendar chip, and the card for the shift the member holds.
    expect(screen.getAllByRole('img', { name: sentence })).toHaveLength(2);
  });
});
