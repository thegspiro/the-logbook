import { afterEach, describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import { useAuthStore } from '../../stores/authStore';
import { EventRSVPSection } from './EventRSVPSection';
import type { RSVP, RSVPHistory } from '../../types/event';

const entry = (overrides: Partial<RSVPHistory>): RSVPHistory => ({
  id: 'h1',
  rsvp_id: 'r1',
  event_id: 'e1',
  user_id: 'u1',
  old_status: null,
  new_status: 'going',
  changed_at: '2026-09-28T23:48:00Z',
  changed_by: null,
  is_automatic: false,
  user_name: 'Jordan Avery',
  changer_name: null,
  ...overrides,
});

const renderSection = (rsvpHistory: RSVPHistory[]) =>
  renderWithRouter(
    <EventRSVPSection
      rsvps={[]}
      rsvpHistory={rsvpHistory}
      timezone="America/Chicago"
      removeConfirmUserId={null}
      onSetRemoveConfirmUserId={vi.fn()}
      onCheckIn={vi.fn()}
      onOpenOverrideModal={vi.fn()}
      onRemoveAttendee={vi.fn()}
      onPrintRoster={vi.fn()}
      onExportCSV={vi.fn()}
    />
  );

describe('EventRSVPSection RSVP activity', () => {
  // The feed printed the stored values: "changed from going to not_going",
  // "RSVP'd as waitlisted" (workflow review W19).
  it('names each status the way the rest of the page does', async () => {
    const user = userEvent.setup();
    renderSection([
      entry({ id: 'h2', old_status: 'going', new_status: 'not_going' }),
      entry({ id: 'h1', user_name: 'Alex Brooks', new_status: 'waitlisted' }),
    ]);

    await user.click(screen.getByRole('button', { name: /RSVP Activity/ }));

    expect(screen.getByText('Not Going')).toBeInTheDocument();
    expect(screen.getByText('Waitlisted')).toBeInTheDocument();
    expect(screen.queryByText('not_going')).not.toBeInTheDocument();
    expect(screen.queryByText('waitlisted')).not.toBeInTheDocument();
  });

  // W19-3: an automatic waitlist promotion is recorded, and marked as the
  // system's doing rather than read as the member's own change.
  it('shows an automatic waitlist promotion as automatic', async () => {
    const user = userEvent.setup();
    renderSection([entry({ old_status: 'waitlisted', new_status: 'going', is_automatic: true })]);

    await user.click(screen.getByRole('button', { name: /RSVP Activity/ }));

    expect(screen.getByText(/was moved from/)).toBeInTheDocument();
    expect(screen.getByText('(automatically, when a spot opened up)')).toBeInTheDocument();
    expect(screen.queryByText(/changed from/)).not.toBeInTheDocument();
  });

  it("shows a member's own change without the automatic note", async () => {
    const user = userEvent.setup();
    renderSection([entry({ old_status: 'going', new_status: 'not_going' })]);

    await user.click(screen.getByRole('button', { name: /RSVP Activity/ }));

    expect(screen.getByText(/changed from/)).toBeInTheDocument();
    expect(screen.queryByText(/automatically/)).not.toBeInTheDocument();
  });

  it('shows an unrecognised stored value as it is rather than dropping it', async () => {
    const user = userEvent.setup();
    renderSection([entry({ new_status: 'tentative' })]);

    await user.click(screen.getByRole('button', { name: /RSVP Activity/ }));

    expect(screen.getByText('tentative')).toBeInTheDocument();
  });
});

const attendee = (n: number, overrides: Partial<RSVP> = {}): RSVP => ({
  id: `rsvp-${n}`,
  event_id: 'e1',
  user_id: `user-${n}`,
  status: 'going',
  guest_count: 0,
  responded_at: '2026-03-10T10:00:00Z',
  updated_at: '2026-03-10T10:00:00Z',
  checked_in: false,
  user_name: `Member ${n}`,
  user_email: `member${n}@example.com`,
  ...overrides,
});

const handlers = () => ({
  onSetRemoveConfirmUserId: vi.fn(),
  onCheckIn: vi.fn(),
  onOpenOverrideModal: vi.fn(),
  onRemoveAttendee: vi.fn(),
  onPrintRoster: vi.fn(),
  onExportCSV: vi.fn(),
});

const setupRoster = (
  rsvps: RSVP[],
  props: Partial<React.ComponentProps<typeof EventRSVPSection>> = {},
  spies = handlers()
) => {
  renderWithRouter(
    <EventRSVPSection
      rsvps={rsvps}
      rsvpHistory={[]}
      timezone="America/Chicago"
      removeConfirmUserId={null}
      {...spies}
      {...props}
    />
  );
  return spies;
};

describe('EventRSVPSection at a shared station', () => {
  const note = /Dietary and accessibility answers are not shown at a shared station/;
  afterEach(() => useAuthStore.setState({ user: null }));

  // The server blanks them there, and a roster with none reads as "nobody asked".
  it('says the answers are left out', () => {
    useAuthStore.setState({ user: { station: { id: 's1', name: 'Hall', areas: ['events'] } } as never });
    setupRoster([attendee(1)]);
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it('says nothing anywhere else', () => {
    setupRoster([attendee(1)]);
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });
});

describe('EventRSVPSection attendee rows', () => {
  it('keeps Check In on the row and the other actions behind the row menu', async () => {
    const user = userEvent.setup();
    const rsvp = attendee(1);
    const spies = setupRoster([rsvp]);

    expect(screen.getByRole('button', { name: 'Check in Member 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Times' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(screen.queryByText('member1@example.com')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Actions for Member 1' }));
    expect(screen.getByText('member1@example.com')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit Times' }));
    expect(spies.onOpenOverrideModal).toHaveBeenCalledWith(rsvp);
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });

  // EV2-62: every row's button read "Check In", so a screen reader's list of
  // buttons could not tell one member's from the next.
  it('names the member on their Check In button', () => {
    setupRoster([attendee(1), attendee(2)]);

    expect(screen.getByRole('button', { name: 'Check in Member 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check in Member 2' })).toBeInTheDocument();
  });

  it('asks before removing, naming the attendee', async () => {
    const user = userEvent.setup();
    const spies = setupRoster([attendee(1)]);

    await user.click(screen.getByRole('button', { name: 'Actions for Member 1' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));

    expect(spies.onSetRemoveConfirmUserId).toHaveBeenCalledWith('user-1');
    expect(spies.onRemoveAttendee).not.toHaveBeenCalled();
  });

  it('removes only on the confirming Yes', async () => {
    const user = userEvent.setup();
    const spies = setupRoster([attendee(1)], { removeConfirmUserId: 'user-1' });

    expect(screen.getByText('Remove Member 1?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes' }));

    expect(spies.onRemoveAttendee).toHaveBeenCalledWith('user-1');
  });

  it('closes the row menu on Escape', async () => {
    const user = userEvent.setup();
    setupRoster([attendee(1)]);

    await user.click(screen.getByRole('button', { name: 'Actions for Member 1' }));
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });

  it('leaves a finalized roster its email and no writes', async () => {
    const user = userEvent.setup();
    setupRoster([attendee(1)], { attendanceFinalized: true });

    expect(screen.queryByRole('button', { name: 'Check in Member 1' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Actions for Member 1' }));

    expect(screen.getByText('member1@example.com')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Times' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });

  it('gives a row with no email and no writes no menu at all', () => {
    setupRoster([attendee(1, { user_email: null })], { readOnlyUserId: 'user-1' });

    expect(screen.getByText('Member 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Actions for / })).not.toBeInTheDocument();
  });

  it('shows Checked In in place of Going, and keeps any other answer beside it', () => {
    setupRoster([
      attendee(1, { checked_in: true, checked_in_at: '2026-03-15T17:55:00Z' }),
      attendee(2, { status: 'maybe', checked_in: true, checked_in_at: '2026-03-15T17:56:00Z' }),
      attendee(3),
    ]);

    expect(screen.getAllByText('Checked In')).toHaveLength(2);
    expect(screen.getAllByText('Going')).toHaveLength(1);
    expect(screen.getByText('Maybe')).toBeInTheDocument();
  });

  it.each(['checked_out_at', 'override_check_out_at'] as const)('shows Checked Out when %s is set', (timeField) => {
    setupRoster([
      attendee(1, { checked_in: true, checked_in_at: '2026-03-15T17:55:00Z', [timeField]: '2026-03-15T19:00:00Z' }),
    ]);

    expect(screen.getByText('Checked Out')).toBeInTheDocument();
    expect(screen.getByText(/^Out:/)).toBeInTheDocument();
    expect(screen.queryByText('Checked In')).not.toBeInTheDocument();
  });

  it('marks a member who checked in once the event was full', () => {
    setupRoster([
      attendee(1, { checked_in: true, checked_in_at: '2026-03-15T17:55:00Z', present_without_seat: true }),
      attendee(2, { checked_in: true, checked_in_at: '2026-03-15T17:56:00Z' }),
    ]);

    expect(screen.getAllByText('No seat')).toHaveLength(1);
  });

  // A correction to one time stores no minutes; the backend reports what
  // finalize will credit, and the row shows that rather than the tapped 90.
  it('shows the credited duration the backend reports', () => {
    setupRoster([
      attendee(1, {
        checked_in: true,
        checked_in_at: '2026-03-15T18:00:00Z',
        checked_out_at: '2026-03-15T19:30:00Z',
        attendance_duration_minutes: 90,
        override_check_out_at: '2026-03-15T19:00:00Z',
        credited_duration_minutes: 60,
      }),
    ]);

    expect(screen.getByText('Duration: 60 min')).toBeInTheDocument();
    expect(screen.queryByText('Duration: 90 min')).not.toBeInTheDocument();
  });
});

describe('EventRSVPSection search and filters', () => {
  const roster = Array.from({ length: 10 }, (_, i) =>
    attendee(i + 1, i < 3 ? { checked_in: true, checked_in_at: '2026-03-15T17:55:00Z' } : {})
  );

  it('offers no search on a roster short enough to read at a glance', () => {
    setupRoster(roster.slice(0, 8));

    expect(screen.queryByRole('searchbox', { name: 'Search attendees' })).not.toBeInTheDocument();
  });

  it('narrows a longer roster by name or email, leaving the heading count alone', async () => {
    const user = userEvent.setup();
    setupRoster(roster);

    await user.type(screen.getByRole('searchbox', { name: 'Search attendees' }), 'member10@');

    expect(screen.getByText('Member 10')).toBeInTheDocument();
    expect(screen.queryByText('Member 1')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Attendance (10)' })).toBeInTheDocument();
  });

  it('says so when nothing matches', async () => {
    const user = userEvent.setup();
    setupRoster(roster);

    await user.type(screen.getByRole('searchbox', { name: 'Search attendees' }), 'zzz');

    expect(screen.getByText('No attendees match.')).toBeInTheDocument();
  });

  it('filters to those not yet checked in', async () => {
    const user = userEvent.setup();
    setupRoster(roster);

    await user.click(screen.getByRole('button', { name: 'Not checked in (7)' }));

    expect(screen.getByRole('button', { name: 'Not checked in (7)' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Member 1')).not.toBeInTheDocument();
    expect(screen.getByText('Member 4')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Check in Member/ })).toHaveLength(7);
  });

  it('holds the filters back until somebody is checked in', () => {
    setupRoster(roster.map((r) => ({ ...r, checked_in: false })));

    expect(screen.queryByRole('button', { name: /^Not checked in/ })).not.toBeInTheDocument();
  });
});

// Owner decision 2026-12-03: the people running an event see what a member
// asked it to know, marked on the row and spelled out only in the row menu.
describe('EventRSVPSection member requests', () => {
  it('marks the row and shows the request, with the note on handling it, in the row menu', async () => {
    const user = userEvent.setup();
    setupRoster([
      attendee(1, { dietary_restrictions: 'Nut allergy', accessibility_needs: 'Ramp access' }),
      attendee(2),
    ]);

    expect(screen.getAllByText('Has a request')).toHaveLength(1);
    expect(screen.queryByText('Nut allergy')).not.toBeInTheDocument();
    expect(screen.queryByText('Ramp access')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Actions for Member 1' }));

    expect(screen.getByText('Dietary restrictions')).toBeInTheDocument();
    expect(screen.getByText('Nut allergy')).toBeInTheDocument();
    expect(screen.getByText('Accessibility needs')).toBeInTheDocument();
    expect(screen.getByText('Ramp access')).toBeInTheDocument();
    expect(
      screen.getByText(
        'The member shared this to help you plan. Please keep it to the people who need it for this event.'
      )
    ).toBeInTheDocument();
  });

  it('shows only the request the member made', async () => {
    const user = userEvent.setup();
    setupRoster([attendee(1, { accessibility_needs: 'Ramp access', dietary_restrictions: '   ' })]);

    await user.click(screen.getByRole('button', { name: 'Actions for Member 1' }));

    expect(screen.getByText('Ramp access')).toBeInTheDocument();
    expect(screen.queryByText('Dietary restrictions')).not.toBeInTheDocument();
  });

  it('says nothing about requests on a row without one', async () => {
    const user = userEvent.setup();
    setupRoster([attendee(1)]);

    expect(screen.queryByText('Has a request')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Actions for Member 1' }));

    expect(screen.getByText('member1@example.com')).toBeInTheDocument();
    expect(screen.queryByText(/shared this to help you plan/)).not.toBeInTheDocument();
  });

  // A closed event with no email to show had no menu at all, which would
  // have left the request with nowhere to be read.
  it('still opens a menu for the request when the row has no other use for one', async () => {
    const user = userEvent.setup();
    setupRoster([attendee(1, { user_email: null, accessibility_needs: 'Ramp access' })], {
      attendanceFinalized: true,
    });

    await user.click(screen.getByRole('button', { name: 'Actions for Member 1' }));

    expect(screen.getByText('Ramp access')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });
});

// Owner decision 2026-12-05: whoever runs the roster sees, beside a Not going
// reply, whether the member asked to be excused and where that stands. The
// reason is never on the roster; the server does not send it.
describe('EventRSVPSection excuse requests', () => {
  it('shows where each decliner’s request stands', () => {
    setupRoster([
      attendee(1, { status: 'not_going', excuse_request_status: 'pending' }),
      attendee(2, { status: 'not_going', excuse_request_status: 'approved' }),
      attendee(3, { status: 'not_going', excuse_request_status: 'denied' }),
      attendee(4, { status: 'not_going', excuse_request_status: 'expired' }),
      attendee(5, { status: 'not_going' }),
    ]);

    expect(screen.getByText('Excuse pending')).toBeInTheDocument();
    expect(screen.getByText('Excused')).toBeInTheDocument();
    expect(screen.getByText('Excuse denied')).toBeInTheDocument();
    expect(screen.getByText('Excuse expired')).toBeInTheDocument();
    expect(screen.getAllByText(/^Excuse|^Excused$/)).toHaveLength(4);
  });

  it('says nothing on a row that is not a decline', () => {
    setupRoster([attendee(1, { status: 'going', excuse_request_status: 'approved' })]);

    expect(screen.queryByText('Excused')).not.toBeInTheDocument();
  });

  it('shows a status it does not know as it is rather than dropping it', () => {
    setupRoster([attendee(1, { status: 'not_going', excuse_request_status: 'escalated' })]);

    expect(screen.getByText('Excuse: escalated')).toBeInTheDocument();
  });
});

// Owner decision 2026-12-05: a host plans from the roster without opening
// every row's menu.
describe('EventRSVPSection planning from requests', () => {
  const roster = () => [
    attendee(1, { dietary_restrictions: 'Nut allergy', accessibility_needs: 'Ramp access' }),
    attendee(2, { dietary_restrictions: 'Vegetarian' }),
    attendee(3),
  ];

  it('counts the requests by kind without showing what any member asked for', () => {
    setupRoster(roster());

    expect(screen.getByText('2 dietary, 1 accessibility')).toBeInTheDocument();
    expect(screen.queryByText('Nut allergy')).not.toBeInTheDocument();
  });

  it('narrows the roster to the members with a request', async () => {
    const user = userEvent.setup();
    setupRoster(roster());

    await user.click(screen.getByRole('button', { name: 'Has a request (2)' }));

    expect(screen.getByText('Member 1')).toBeInTheDocument();
    expect(screen.getByText('Member 2')).toBeInTheDocument();
    expect(screen.queryByText('Member 3')).not.toBeInTheDocument();
    // Nobody is checked in, so the check-in filters still wait.
    expect(screen.queryByRole('button', { name: /^Checked in/ })).not.toBeInTheDocument();
  });

  // A member who changed to Not Going keeps the answer they gave while going.
  it("does not count or list a declined member's old answer", async () => {
    const user = userEvent.setup();
    setupRoster([...roster(), attendee(4, { status: 'not_going', dietary_restrictions: 'Halal' })]);

    expect(screen.getByText('2 dietary, 1 accessibility')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Has a request (2)' }));
    expect(screen.queryByText('Member 4')).not.toBeInTheDocument();
  });

  // EV2-60: the row said "Has a request" while the filter of that name left
  // the row out, and its menu still spelled out the old answer.
  it("does not mark a declined member's row or show their old answer in its menu", async () => {
    const user = userEvent.setup();
    setupRoster([attendee(4, { status: 'not_going', dietary_restrictions: 'Halal' })]);

    expect(screen.queryByText('Has a request')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Actions for Member 4' }));
    expect(screen.queryByText('Halal')).not.toBeInTheDocument();
    expect(screen.queryByText(/shared this to help you plan/)).not.toBeInTheDocument();
  });

  it('offers no request filter or count when nobody has one', () => {
    setupRoster([attendee(1), attendee(2)]);

    expect(screen.queryByRole('button', { name: /^Has a request/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Requests:')).not.toBeInTheDocument();
  });

  // An empty roster on an event that never asked read as "nobody has a
  // restriction".
  it('says when the event did not ask about food, and only then', () => {
    setupRoster([attendee(1)], { asksDietary: false });
    expect(screen.getByText(/members were not asked for dietary restrictions/)).toBeInTheDocument();
  });

  it('says nothing about food on an event that asks', () => {
    setupRoster([attendee(1)], { asksDietary: true });
    expect(screen.queryByText(/members were not asked for dietary restrictions/)).not.toBeInTheDocument();
  });
});

describe('EventRSVPSection row menu keyboard', () => {
  it('moves through the actions with the arrow keys and hands focus back on Escape', async () => {
    const user = userEvent.setup();
    setupRoster([attendee(1)]);
    const trigger = screen.getByRole('button', { name: 'Actions for Member 1' });

    await user.click(trigger);
    expect(screen.getByRole('button', { name: 'Edit Times' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Edit Times' })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
