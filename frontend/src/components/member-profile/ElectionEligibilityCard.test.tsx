/**
 * A member's own typical election eligibility on their profile: a verdict
 * per meeting kind, the numbers behind it, and every position.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { renderWithRouter } from '../../test/utils';
import type { MyElectionEligibility, MyMeetingKindEligibility } from '../../types/election';
import { formatCalendarDate } from '../../utils/dateFormatting';

const getMyEligibility = vi.fn();

vi.mock('../../services/api', () => ({
  electionService: {
    getMyEligibility: (...a: unknown[]) => getMyEligibility(...a) as unknown,
  },
}));

import { ElectionEligibilityCard } from './ElectionEligibilityCard';

const kind = (over: Partial<MyMeetingKindEligibility>): MyMeetingKindEligibility => ({
  meeting_kind: 'regular',
  eligible: true,
  reason: null,
  wait: { meeting_kind: 'regular', state: 'no_rule' },
  attendance: [],
  requires_check_in: false,
  positions: [],
  other_items_may_vote: true,
  ...over,
});

const regularMember: MyElectionEligibility = {
  member_type_label: 'Regular',
  type_since: '2021-03-03',
  as_of: '2026-12-15',
  kinds: [
    kind({
      requires_check_in: true,
      positions: [
        { name: 'President', may_vote: true },
        { name: 'Chief', may_vote: true },
      ],
    }),
    kind({
      meeting_kind: 'annual',
      eligible: false,
      reason: 'Attended 4 of the last 12 meetings; 6 required to vote',
      attendance: [{ mode: 'count', met: false, attended: 4, considered: 12, required: 6, waived: 0 }],
      other_items_may_vote: false,
    }),
    kind({
      meeting_kind: 'bylaws',
      attendance: [{ mode: 'percent', met: true, actual_pct: 58.3, min_pct: 50, period_months: 12 }],
    }),
    kind({ meeting_kind: 'special' }),
  ],
};

const withRegular = (over: Partial<MyMeetingKindEligibility>): MyElectionEligibility => ({
  ...regularMember,
  kinds: [kind(over)],
});

const section = async (name: string) => screen.findByRole('region', { name });

describe('ElectionEligibilityCard', () => {
  beforeEach(() => {
    getMyEligibility.mockReset();
    getMyEligibility.mockResolvedValue(structuredClone(regularMember));
  });

  it('shows a verdict for each of the four meeting kinds', async () => {
    renderWithRouter(<ElectionEligibilityCard />);

    expect(within(await section('Regular business meeting')).getByText('Eligible')).toBeInTheDocument();
    expect(within(await section('Annual meeting')).getByText('Not eligible')).toBeInTheDocument();
    expect(within(await section('Bylaws amendment')).getByText('Eligible')).toBeInTheDocument();
    expect(within(await section('Special meeting')).getByText('Eligible')).toBeInTheDocument();
    expect(screen.getByText(`As of ${formatCalendarDate('2026-12-15')}`)).toBeInTheDocument();
    expect(screen.getByText('Regular')).toBeInTheDocument();
  });

  it('shows the attendance numbers when short', async () => {
    renderWithRouter(<ElectionEligibilityCard />);

    const annual = within(await section('Annual meeting'));
    expect(annual.getByText('Attendance: 4 of the last 12 meetings. 6 are required.')).toBeInTheDocument();
    expect(annual.getByText('You cannot vote on any position at this meeting.')).toBeInTheDocument();
    expect(annual.queryByRole('list')).not.toBeInTheDocument();
  });

  // The window stays the last 12 when one is waived; "6 of the last 11"
  // would tell the member an older meeting had been pulled in.
  it('names the window as well as the count when a meeting was waived', async () => {
    getMyEligibility.mockResolvedValue(
      withRegular({
        attendance: [
          { mode: 'count', met: true, attended: 6, considered: 11, looked_back: 12, required: 6, waived: 1 },
        ],
      })
    );
    renderWithRouter(<ElectionEligibilityCard />);

    expect(
      await screen.findByText('Attendance: 6 of 11 meetings counted (the last 12, 1 waived). 6 are required.')
    ).toBeInTheDocument();
  });

  // Two rules with the same numbers differ only by which meetings count.
  it('names the meeting types a rule counts', async () => {
    getMyEligibility.mockResolvedValue(
      withRegular({
        attendance: [
          {
            mode: 'count',
            met: true,
            attended: 5,
            considered: 6,
            looked_back: 6,
            required: 3,
            waived: 0,
            meeting_types: ['business'],
          },
          {
            mode: 'count',
            met: false,
            attended: 2,
            considered: 5,
            looked_back: 6,
            required: 3,
            waived: 1,
            meeting_types: ['special'],
          },
          { mode: 'percent', met: true, actual_pct: 80, min_pct: 50, period_months: 12, meeting_types: ['business'] },
        ],
      })
    );
    renderWithRouter(<ElectionEligibilityCard />);

    expect(
      await screen.findByText('Attendance: 5 of the last 6 business meetings. 3 are required.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Attendance: 2 of 5 special meetings counted (the last 6, 1 waived). 3 are required.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Attendance: 80.0% of business meetings over the last 12 months. 50% is required.')
    ).toBeInTheDocument();
  });

  it('says "is required" for a single meeting', async () => {
    getMyEligibility.mockResolvedValue(
      withRegular({
        attendance: [{ mode: 'count', met: true, attended: 2, considered: 3, looked_back: 3, required: 1, waived: 0 }],
      })
    );
    renderWithRouter(<ElectionEligibilityCard />);

    expect(await screen.findByText('Attendance: 2 of the last 3 meetings. 1 is required.')).toBeInTheDocument();
  });

  it('rounds a fractional minimum percentage', async () => {
    getMyEligibility.mockResolvedValue(
      withRegular({
        attendance: [{ mode: 'percent', met: true, actual_pct: 75, min_pct: 66.6667, period_months: 12 }],
      })
    );
    renderWithRouter(<ElectionEligibilityCard />);

    expect(
      await screen.findByText('Attendance: 75.0% over the last 12 months. 66.67% is required.')
    ).toBeInTheDocument();
  });

  it('shows a percentage rule with its minimum', async () => {
    renderWithRouter(<ElectionEligibilityCard />);

    const bylaws = within(await section('Bylaws amendment'));
    expect(bylaws.getByText('Attendance: 58.3% over the last 12 months. 50% is required.')).toBeInTheDocument();
  });

  it('says when no attendance is required', async () => {
    renderWithRouter(<ElectionEligibilityCard />);

    expect(within(await section('Special meeting')).getByText('Attendance: none required')).toBeInTheDocument();
  });

  it('lists every position and the all-other-items row', async () => {
    renderWithRouter(<ElectionEligibilityCard />);

    const items = within(await section('Regular business meeting')).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Presidentcan vote',
      'Chiefcan vote',
      'All other itemscan vote',
    ]);
  });

  it('marks a position the member cannot vote on', async () => {
    getMyEligibility.mockResolvedValue(
      withRegular({
        positions: [
          { name: 'President', may_vote: true },
          { name: 'Chief', may_vote: false },
        ],
      })
    );
    renderWithRouter(<ElectionEligibilityCard />);

    const items = within(await section('Regular business meeting')).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Presidentcan vote',
      'Chiefcannot vote',
      'All other itemscan vote',
    ]);
  });

  it('shows the check-in line only where required', async () => {
    renderWithRouter(<ElectionEligibilityCard />);

    await section('Special meeting');
    const lines = screen.getAllByText('You must check in at the meeting to vote.');
    expect(lines).toHaveLength(1);
    expect((await section('Regular business meeting')).contains(lines[0] ?? null)).toBe(true);
  });

  // Only the end of the wait: attendance or the member's type can still
  // keep them from voting after it, so the date is not a promise of a vote.
  it('shows when a pending waiting period ends', async () => {
    getMyEligibility.mockResolvedValue(
      withRegular({
        eligible: false,
        reason: 'Administrative members may vote 12 months after becoming administrative',
        wait: { meeting_kind: 'regular', state: 'waiting', months: 12, eligible_from: '2027-06-10' },
        other_items_may_vote: false,
      })
    );
    renderWithRouter(<ElectionEligibilityCard />);

    expect(await screen.findByText(`Waiting period ends ${formatCalendarDate('2027-06-10')}`)).toBeInTheDocument();
  });

  it('shows a finished or waived waiting period as complete', async () => {
    getMyEligibility.mockResolvedValue(withRegular({ wait: { meeting_kind: 'regular', state: 'waived', months: 12 } }));
    renderWithRouter(<ElectionEligibilityCard />);

    expect(await screen.findByText('Waiting period: complete')).toBeInTheDocument();
  });

  it('says so when the member type does not vote at a meeting', async () => {
    getMyEligibility.mockResolvedValue(
      withRegular({
        eligible: false,
        reason: 'Social members may not vote',
        wait: { meeting_kind: 'regular', state: 'never' },
        other_items_may_vote: false,
      })
    );
    renderWithRouter(<ElectionEligibilityCard />);

    const regular = within(await section('Regular business meeting'));
    expect(regular.getByText('Your member type does not vote at this meeting.')).toBeInTheDocument();
    expect(regular.queryByText(/^Attendance:/)).not.toBeInTheDocument();
  });

  it('gives the reason when the rules pass but no item allows the member type', async () => {
    getMyEligibility.mockResolvedValue(
      withRegular({
        eligible: false,
        reason: 'Your member type cannot vote on any item at this meeting.',
        positions: [{ name: 'Chief', may_vote: false }],
        other_items_may_vote: false,
      })
    );
    renderWithRouter(<ElectionEligibilityCard />);

    const regular = within(await section('Regular business meeting'));
    expect(regular.getByText('Not eligible')).toBeInTheDocument();
    expect(regular.getByText('Your member type cannot vote on any item at this meeting.')).toBeInTheDocument();
    expect(regular.queryByRole('list')).not.toBeInTheDocument();
  });

  it('always shows the standing note and the secretary line', async () => {
    renderWithRouter(<ElectionEligibilityCard />);

    expect(
      await screen.findByText(
        'This shows your typical eligibility under the rules the secretary has set. A specific election may have different rules or exceptions.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Questions? Reach out to the secretary.')).toBeInTheDocument();
  });

  it('renders a position name as text', async () => {
    getMyEligibility.mockResolvedValue(withRegular({ positions: [{ name: '<b>Chief</b>', may_vote: true }] }));
    renderWithRouter(<ElectionEligibilityCard />);

    expect(await screen.findByText('<b>Chief</b>')).toBeInTheDocument();
    expect(screen.queryByText('Chief', { selector: 'b' })).not.toBeInTheDocument();
  });

  it('reports a load failure', async () => {
    getMyEligibility.mockRejectedValue(new Error('boom'));
    renderWithRouter(<ElectionEligibilityCard />);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Eligible')).not.toBeInTheDocument();
  });

  // The card sits on every member's own profile, so an answer without the
  // meeting kinds (an older server, a stub) must cost this card, not the page.
  it('reports a load failure for an answer without the meeting kinds', async () => {
    getMyEligibility.mockResolvedValue({});
    renderWithRouter(<ElectionEligibilityCard />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load election eligibility');
    expect(screen.getByRole('heading', { name: 'Election eligibility' })).toBeInTheDocument();
  });

  it('reads the eligibility again when the page says it changed', async () => {
    const { rerender } = renderWithRouter(<ElectionEligibilityCard refreshKey={0} />);
    expect(within(await section('Annual meeting')).getByText('Not eligible')).toBeInTheDocument();

    getMyEligibility.mockResolvedValue({
      ...structuredClone(regularMember),
      kinds: regularMember.kinds.map((k) => kind({ meeting_kind: k.meeting_kind })),
    });
    rerender(<ElectionEligibilityCard refreshKey={1} />);

    await waitFor(() => expect(getMyEligibility).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('Not eligible')).not.toBeInTheDocument());
  });

  it('drops an earlier load failure once a later read succeeds', async () => {
    getMyEligibility.mockRejectedValueOnce(new Error('boom'));
    const { rerender } = renderWithRouter(<ElectionEligibilityCard refreshKey={0} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    rerender(<ElectionEligibilityCard refreshKey={1} />);

    expect(within(await section('Regular business meeting')).getByText('Eligible')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('asks only for the signed-in member', async () => {
    renderWithRouter(<ElectionEligibilityCard />);

    await section('Regular business meeting');
    expect(getMyEligibility).toHaveBeenCalledTimes(1);
    expect(getMyEligibility.mock.calls[0]).toEqual([]);
  });
});
