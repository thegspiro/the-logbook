import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ShiftRecord } from '../../../modules/scheduling';
import { toDateKey } from '../../../modules/scheduling/utils/shiftBoard';
import ShiftSeatList from './ShiftSeatList';

const ME = 'me-1';

const seat = (userId: string, position: string, name: string) => ({
  assignment_id: `a-${userId}`,
  user_id: userId,
  user_name: name,
  position,
  status: 'assigned',
});

// ShiftSeatList reads the real clock: it renders the claim controls only while
// `isShiftOpen` holds, and that closes the day after the shift runs. A
// hardcoded date here is a time bomb — see the matching note in
// modules/scheduling/utils/shiftBoard.test.ts.
const TODAY_KEY = toDateKey(new Date());
const TOMORROW_KEY = toDateKey(new Date(Date.now() + 24 * 60 * 60 * 1000));

// The default fixture's start must be an *instant* in the future, not a fixed
// wall-clock time: `memberSignupClosedReason` compares it against `Date.now()`,
// so a literal `T22:00:00Z` would close every default-fixture shift after 22:00
// UTC and take this file and ShiftSeatList's red on a commit that touched
// neither — the same time-bomb class the comment above describes, one level
// down.
const FUTURE_START = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();

// A shift that ran long ago, and whose start says so too. The two have to
// agree: the claim rules take the start instant as the authority (so an
// overnight shift's midnight rollover cannot close a live reopening), and a
// past date paired with a future start is not a shift any department could
// have had.
const LONG_PAST = {
  shift_date: '2000-01-01',
  start_time: '2000-01-01T08:00:00Z',
  end_time: '2000-01-01T20:00:00Z',
};

const shift = (overrides: Partial<ShiftRecord> = {}): ShiftRecord => ({
  id: 's1',
  organization_id: 'org',
  shift_date: TODAY_KEY,
  start_time: FUTURE_START,
  end_time: `${TOMORROW_KEY}T10:00:00Z`,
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

const onClaim = vi.fn();
const onRelease = vi.fn();

const renderList = (props: Partial<React.ComponentProps<typeof ShiftSeatList>> = {}) =>
  render(
    <ShiftSeatList
      shift={shift()}
      currentUserId={ME}
      timezone="America/New_York"
      eligiblePositions={['firefighter']}
      onClaim={onClaim}
      onRelease={onRelease}
      {...props}
    />
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ShiftSeatList', () => {
  it('gives no verdict on the member while their seats are being looked up', () => {
    renderList({ eligiblePositions: [], eligibility: 'loading' });
    expect(screen.getByText(/Checking which seats you can take/)).toBeInTheDocument();
    expect(screen.queryByText(/not cleared/)).not.toBeInTheDocument();
  });

  it('offers to look again when the lookup failed', async () => {
    const onRetryEligibility = vi.fn();
    renderList({ eligiblePositions: [], eligibility: 'failed', onRetryEligibility });
    expect(screen.queryByText(/not cleared/)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryEligibility).toHaveBeenCalledTimes(1);
  });

  it('shows how short the crew is', () => {
    renderList({ shift: shift({ roster: [seat('u1', 'officer', 'Dana Ruiz')], attendee_count: 1 }) });
    expect(screen.getByText('3 of 4 seats open')).toBeInTheDocument();
  });

  it('names the crew already on the shift', () => {
    renderList({ shift: shift({ roster: [seat('u1', 'officer', 'Dana Ruiz')], attendee_count: 1 }) });
    expect(screen.getByText('Dana Ruiz')).toBeInTheDocument();
    expect(screen.getAllByText('Open seat')).not.toHaveLength(0);
  });

  it('claims the first seat the member is cleared for, in one tap', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: /take a seat on this shift/i }));
    // Not the officer or driver seat: the member is only cleared to ride.
    expect(onClaim).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }), 'firefighter');
  });

  // On a phone the day panel is narrow and a seat label such as
  // DRIVER/OPERATOR takes much of the row; a truncated name ("Morgan …") left
  // the officer unable to tell who held the seat.
  it("lets a seated member's name wrap rather than cut it short", () => {
    renderList({ shift: shift({ roster: [seat('u1', 'driver', 'Morgan Kimberly-Alexander')], attendee_count: 1 }) });
    const name = screen.getByText('Morgan Kimberly-Alexander');
    expect(name).not.toHaveClass('truncate');
    expect(name).toHaveClass('break-words');
  });

  it('lets a member take a specific open seat from the roster', async () => {
    const user = userEvent.setup();
    renderList({ eligiblePositions: ['driver', 'firefighter'] });
    // The seat is named the way the template that created it names it —
    // "Driver/Operator", not the stored `driver` token.
    await user.click(screen.getByRole('button', { name: /take the Driver\/Operator seat/i }));
    expect(onClaim).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }), 'driver');
  });

  it('names a seat the way the template that created it does', () => {
    // A template with two EMT seats listed them as "EMS" on the board: the
    // stored token was printed where the label belonged.
    renderList({
      shift: shift({
        positions: [
          { position: 'ems', required: true },
          { position: 'ems', required: true },
        ],
      }),
    });
    expect(screen.getAllByText('EMT')).toHaveLength(2);
    expect(screen.queryByText('ems')).not.toBeInTheDocument();
  });

  it('does not offer a seat the member is not cleared for', () => {
    renderList({ eligiblePositions: ['firefighter'] });
    const officerSeat = screen.getByRole('button', { name: /officer seat — you are not cleared for it/i });
    expect(officerSeat).toBeDisabled();
  });

  it('explains that an assigned member already holds a seat rather than implying they are not cleared', () => {
    renderList({ shift: shift({ roster: [seat(ME, 'firefighter', 'You')], attendee_count: 1 }) });

    expect(
      screen.getByRole('button', { name: 'Firefighter seat — you already hold a seat on this shift' })
    ).toBeDisabled();
    expect(screen.queryByRole('button', { name: /you are not cleared for it/ })).not.toBeInTheDocument();
  });

  it('explains itself rather than showing a dead button', () => {
    // A greyed-out control with no reason reads as a broken page.
    renderList({ eligiblePositions: [] });
    expect(screen.getByText(/not cleared for any seat/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /take a seat/i })).not.toBeInTheDocument();
  });

  it('offers to give up a shift the member already holds', async () => {
    const user = userEvent.setup();
    const mine = shift({ roster: [seat(ME, 'driver', 'You')], attendee_count: 1 });
    renderList({ shift: mine });
    expect(screen.getByText("You're on it")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /give up this shift/i }));
    expect(onRelease).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }));
  });

  it('says there is nothing to claim on a full crew', () => {
    const full = shift({
      roster: [
        seat('u1', 'officer', 'A'),
        seat('u2', 'driver', 'B'),
        seat('u3', 'firefighter', 'C'),
        seat('u4', 'firefighter', 'D'),
      ],
      attendee_count: 4,
    });
    renderList({ shift: full });
    expect(screen.getByText('Fully staffed')).toBeInTheDocument();
    expect(screen.getByText(/this crew is full/i)).toBeInTheDocument();
  });

  it('blocks a second tap while a claim is in flight', () => {
    renderList({ pending: true });
    expect(screen.getByRole('button', { name: /working/i })).toBeDisabled();
  });
});

describe('a shift nobody can sign up for', () => {
  it('offers no claim on a cancelled shift', () => {
    // The server refuses self-signup outright, so a claim button here can
    // only ever produce an error toast.
    renderList({ shift: shift({ status: 'cancelled' }) });
    expect(screen.getByText(/this shift was cancelled/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /take a seat on this shift/i })).not.toBeInTheDocument();
  });

  it('offers no claim on a finalized shift', () => {
    renderList({ shift: shift({ is_finalized: true }) });
    expect(screen.getByText(/has been finalized/i)).toBeInTheDocument();
  });

  it('offers no claim on a shift that has already run', () => {
    renderList({ shift: shift(LONG_PAST) });
    expect(screen.getByText(/has already run/i)).toBeInTheDocument();
  });

  it('does not offer to give up a shift that has already run', () => {
    const past = shift({ ...LONG_PAST, roster: [seat(ME, 'driver', 'You')], attendee_count: 1 });
    renderList({ shift: past });
    expect(screen.queryByRole('button', { name: /give up this shift/i })).not.toBeInTheDocument();
  });

  it('counts a cancelled shift as no shortage', () => {
    // Four empty seats nobody can fill is not a staffing gap; counting it is
    // how a quiet day reads as urgent.
    renderList({ shift: shift({ status: 'cancelled' }) });
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.queryByText(/seats open/i)).not.toBeInTheDocument();
  });
});

describe('a pending offer of this seat', () => {
  const onAnswerOffer = vi.fn();
  const onCancelOffer = vi.fn();

  const offer = (overrides = {}) =>
    ({
      id: 'sw1',
      offering_shift_id: 's1',
      requesting_user_id: 'u2',
      requesting_user_name: 'Dana Ruiz',
      target_user_id: ME,
      target_user_name: 'You',
      status: 'pending',
      created_at: '2026-08-20T00:00:00Z',
      ...overrides,
    }) as never;

  it('tells the member an offer is waiting on them', () => {
    renderList({ offerToMe: offer(), onAnswerOffer });
    expect(screen.getByText(/Dana Ruiz offered you this seat/i)).toBeInTheDocument();
  });

  it('accepts the offer', async () => {
    const user = userEvent.setup();
    renderList({ offerToMe: offer(), onAnswerOffer });
    await user.click(screen.getByRole('button', { name: /take the shift/i }));
    expect(onAnswerOffer).toHaveBeenCalledWith(expect.objectContaining({ id: 'sw1' }), true);
  });

  it('declines the offer', async () => {
    const user = userEvent.setup();
    renderList({ offerToMe: offer(), onAnswerOffer });
    await user.click(screen.getByRole('button', { name: /decline/i }));
    expect(onAnswerOffer).toHaveBeenCalledWith(expect.objectContaining({ id: 'sw1' }), false);
  });

  it('says the shift is still yours while your own offer stands', () => {
    // The whole promise of offering rather than releasing: the seat is never
    // left empty, so the member has to be able to see that it is still theirs.
    const mine = shift({ roster: [seat(ME, 'driver', 'You')], attendee_count: 1 });
    renderList({
      shift: mine,
      offerFromMe: offer({ requesting_user_id: ME, target_user_id: 'u9', target_user_name: 'T. Nguyen' }),
      onCancelOffer,
    });
    expect(screen.getByText(/Offered to T\. Nguyen/i)).toBeInTheDocument();
    expect(screen.getByText(/still yours until they accept/i)).toBeInTheDocument();
  });

  it('says an exchange also needs an officer', () => {
    const mine = shift({ roster: [seat(ME, 'driver', 'You')], attendee_count: 1 });
    renderList({
      shift: mine,
      offerFromMe: offer({
        requesting_user_id: ME,
        target_user_id: 'u9',
        target_user_name: 'T. Nguyen',
        requesting_shift_id: 'shift-2',
      }),
      onCancelOffer,
    });
    expect(screen.getByText('Exchange asked of T. Nguyen')).toBeInTheDocument();
    expect(screen.getByText(/still yours until they accept and an officer approves/i)).toBeInTheDocument();
  });

  it("hides give-up while the member's own offer is still standing", async () => {
    // Releasing the seat, or offering it to somebody else, would leave the
    // first recipient holding an offer that can no longer be honoured — and
    // two members each told the seat is theirs to accept.
    const mine = shift({ roster: [seat(ME, 'driver', 'You')], attendee_count: 1 });
    renderList({
      shift: mine,
      offerFromMe: offer({ requesting_user_id: ME, target_user_id: 'u9' }),
      onCancelOffer,
    });
    expect(screen.queryByRole('button', { name: /give up this shift/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /withdraw the offer/i })).toBeInTheDocument();
  });

  it('offers give-up again once no offer stands', () => {
    const mine = shift({ roster: [seat(ME, 'driver', 'You')], attendee_count: 1 });
    renderList({ shift: mine });
    expect(screen.getByRole('button', { name: /give up this shift/i })).toBeInTheDocument();
  });

  it('lets the offerer withdraw it', async () => {
    const user = userEvent.setup();
    const mine = shift({ roster: [seat(ME, 'driver', 'You')], attendee_count: 1 });
    renderList({
      shift: mine,
      offerFromMe: offer({ requesting_user_id: ME, target_user_id: 'u9' }),
      onCancelOffer,
    });
    await user.click(screen.getByRole('button', { name: /withdraw the offer/i }));
    expect(onCancelOffer).toHaveBeenCalledWith(expect.objectContaining({ id: 'sw1' }));
  });

  it('shows no banner when nothing is pending', () => {
    renderList();
    expect(screen.queryByText(/offered you this seat/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/offered to/i)).not.toBeInTheDocument();
  });
});

describe('a shift that has already started', () => {
  const started = () => shift({ start_time: new Date(Date.now() - 60 * 60_000).toISOString() });

  it('says it has started rather than that it has already run', () => {
    render(
      <ShiftSeatList
        shift={started()}
        currentUserId={ME}
        timezone="UTC"
        eligiblePositions={['firefighter']}
        onClaim={vi.fn()}
        onRelease={vi.fn()}
      />
    );
    expect(screen.getByText('This shift has already started.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /take a seat on this shift/i })).not.toBeInTheDocument();
  });

  it('still says cancelled when the shift was cancelled', () => {
    // Cancelled is the more informative answer, and it is the precedence the
    // backend rule uses too — its window check defers to the mutability check.
    render(
      <ShiftSeatList
        shift={{ ...started(), status: 'cancelled' }}
        currentUserId={ME}
        timezone="UTC"
        eligiblePositions={['firefighter']}
        onClaim={vi.fn()}
        onRelease={vi.fn()}
      />
    );
    expect(screen.getByText('This shift was cancelled.')).toBeInTheDocument();
  });

  it('offers the seats again inside a late-signup window', () => {
    render(
      <ShiftSeatList
        shift={{ ...started(), late_signup_until: new Date(Date.now() + 15 * 60_000).toISOString() }}
        currentUserId={ME}
        timezone="UTC"
        eligiblePositions={['firefighter']}
        onClaim={vi.fn()}
        onRelease={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: /take a seat on this shift/i })).toBeInTheDocument();
  });

  it("prefers the server's own reason when the detail response supplied one", () => {
    render(
      <ShiftSeatList
        shift={{ ...started(), signup_closed_reason: 'Late signup for this shift has closed.' }}
        currentUserId={ME}
        timezone="UTC"
        eligiblePositions={['firefighter']}
        onClaim={vi.fn()}
        onRelease={vi.fn()}
      />
    );
    expect(screen.getByText('Late signup for this shift has closed.')).toBeInTheDocument();
  });
});

describe('a swap offer on a shift past its signup deadline', () => {
  const started = () => shift({ start_time: new Date(Date.now() - 60 * 60_000).toISOString() });
  const offer = {
    id: 'sw1',
    offering_shift_id: 's1',
    requesting_user_id: 'other-1',
    requesting_user_name: 'Dana Reed',
    target_user_id: ME,
    status: 'pending',
  };

  it('withdraws "Take the shift" but keeps Decline', () => {
    // Accepting is the offerer withdrawing and the accepter signing up, so the
    // server refuses it past the deadline. The offerer is still owed an answer.
    const onAnswerOffer = vi.fn();
    render(
      <ShiftSeatList
        shift={started()}
        currentUserId={ME}
        timezone="UTC"
        eligiblePositions={['firefighter']}
        onClaim={vi.fn()}
        onRelease={vi.fn()}
        offerToMe={offer as never}
        onAnswerOffer={onAnswerOffer}
      />
    );

    expect(screen.queryByRole('button', { name: /take the shift/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /decline/i })).toBeInTheDocument();
  });

  it('offers acceptance while the shift is still ahead', () => {
    render(
      <ShiftSeatList
        shift={shift()}
        currentUserId={ME}
        timezone="UTC"
        eligiblePositions={['firefighter']}
        onClaim={vi.fn()}
        onRelease={vi.fn()}
        offerToMe={offer as never}
        onAnswerOffer={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /take the shift/i })).toBeInTheDocument();
  });
});

// A station tour is staffed from the schedule but is not a duty crew (owner
// decision, 2026-11-24): the sheet is headed by its event, and each seat by
// the job it is for, because every seat there has the one placeholder position.
describe('ShiftSeatList on a community outreach sheet', () => {
  const tour = (overrides: Partial<ShiftRecord> = {}) =>
    shift({
      is_outreach: true,
      outreach_title: 'Station Tour for Lincoln Elementary',
      positions: [
        { position: 'volunteer', required: true },
        { position: 'volunteer', required: true },
      ],
      roster: [
        { ...seat('u1', 'volunteer', 'Dana Ruiz'), outreach_role: 'tour_guide', outreach_role_label: 'Tour Guide' },
      ],
      attendee_count: 1,
      outreach_roles: [{ role: 'tour_guide', label: 'Tour Guide', total: 2, filled: 1, remaining: 1 }],
      ...overrides,
    });

  it('is headed by the event and tagged, not named as a duty crew', () => {
    renderList({ shift: tour(), eligiblePositions: ['volunteer'] });

    expect(screen.getByRole('heading', { name: 'Station Tour for Lincoln Elementary' })).toBeInTheDocument();
    expect(screen.getByText('Community outreach')).toBeInTheDocument();
    expect(screen.queryByText(/Duty Crew/)).not.toBeInTheDocument();
  });

  it('labels each seat with its role instead of Volunteer', () => {
    renderList({ shift: tour(), eligiblePositions: ['volunteer'] });

    // One for the member holding the role, one for the seat still open.
    expect(screen.getAllByText('Tour Guide')).toHaveLength(2);
    expect(screen.queryByText('Volunteer')).not.toBeInTheDocument();
  });

  it('claims an open seat for the role it shows', async () => {
    const user = userEvent.setup();
    renderList({ shift: tour(), eligiblePositions: ['volunteer'] });

    await user.click(screen.getByRole('button', { name: 'Take the Tour Guide seat on this event' }));

    expect(onClaim).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }), 'volunteer', 'tour_guide');
  });

  it('names the role on the main button when only one is left', async () => {
    const user = userEvent.setup();
    renderList({ shift: tour(), eligiblePositions: ['volunteer'] });

    await user.click(screen.getByRole('button', { name: 'Sign up as Tour Guide' }));

    expect(onClaim).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }), 'volunteer', 'tour_guide');
  });

  it('has the member pick a seat when more than one role is open', () => {
    renderList({
      shift: tour({
        roster: [],
        attendee_count: 0,
        outreach_roles: [
          { role: 'tour_guide', label: 'Tour Guide', total: 1, filled: 0, remaining: 1 },
          { role: 'educator', label: 'Educator', total: 1, filled: 0, remaining: 1 },
        ],
      }),
      eligiblePositions: ['volunteer'],
    });

    expect(screen.getByText('Choose a role above to sign up.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Sign up as/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take the Educator seat on this event' })).toBeInTheDocument();
  });
});

describe('ShiftSeatList wording on a community outreach sheet', () => {
  const mine = () =>
    shift({
      is_outreach: true,
      outreach_title: 'Station Tour for Lincoln Elementary',
      positions: [{ position: 'volunteer', required: true }],
      roster: [{ ...seat(ME, 'volunteer', 'You'), outreach_role: 'tour_guide', outreach_role_label: 'Tour Guide' }],
      attendee_count: 1,
      outreach_roles: [{ role: 'tour_guide', label: 'Tour Guide', total: 1, filled: 1, remaining: 0 }],
    });

  it('offers to give up the event, not a shift', () => {
    renderList({ shift: mine(), eligiblePositions: ['volunteer'] });

    expect(screen.getByRole('button', { name: 'Give up this event' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /shift/i })).not.toBeInTheDocument();
  });

  it('still offers to give up a duty shift', () => {
    renderList({ shift: shift({ roster: [seat(ME, 'driver', 'You')], attendee_count: 1 }) });

    expect(screen.getByRole('button', { name: 'Give up this shift' })).toBeInTheDocument();
  });
});

// App review B19 pass 8.
describe('ShiftSeatList, app review B19 pass 8', () => {
  const twoRoleTour = () =>
    shift({
      is_outreach: true,
      outreach_title: 'Station Tour for Lincoln Elementary',
      positions: [
        { position: 'volunteer', required: true },
        { position: 'volunteer', required: true },
      ],
      roster: [],
      attendee_count: 0,
      outreach_roles: [
        { role: 'tour_guide', label: 'Tour Guide', total: 1, filled: 0, remaining: 1 },
        { role: 'educator', label: 'Educator', total: 1, filled: 0, remaining: 1 },
      ],
    });

  // SCH2-62: the owner decision of 2026-12-05 calls an outreach sheet an event
  // in its messages; this one still said "shift".
  it('says a member is not cleared for any seat on this event', () => {
    renderList({ shift: twoRoleTour(), eligiblePositions: [] });

    expect(screen.getByText('You are not cleared for any seat on this event.')).toBeInTheDocument();
  });

  // SCH2-63: with more than one role open the member picks a seat, and the
  // note that they may sign up while on leave was dropped with the button.
  it('keeps the leave note when the member has to choose a role', () => {
    renderList({ shift: twoRoleTour(), eligiblePositions: ['volunteer'], onLeave: true });

    expect(screen.getByText('Choose a role above to sign up.')).toBeInTheDocument();
    expect(screen.getByText('You are on a leave of absence on this day. You can still sign up.')).toBeInTheDocument();
  });
});
