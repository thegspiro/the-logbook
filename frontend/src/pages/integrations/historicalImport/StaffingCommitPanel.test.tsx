import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { StaffingCommitPreview, StaffingUnfilledView } from '../../../modules/integrations/types/historicalImport';

const mockPreview = vi.fn();
const mockUnfilled = vi.fn();
const mockAssign = vi.fn();
const mockMembers = vi.fn();
const mockOption = vi.fn();
const mockCommit = vi.fn();

vi.mock('../../../modules/integrations/services/historicalImportApi', () => ({
  historicalImportService: {
    getStaffingCommit: (...a: unknown[]) => mockPreview(...a) as unknown,
    getStaffingUnfilled: (...a: unknown[]) => mockUnfilled(...a) as unknown,
    assignStaffingUnfilled: (...a: unknown[]) => mockAssign(...a) as unknown,
    updateStaffingMembers: (...a: unknown[]) => mockMembers(...a) as unknown,
    setStaffingOptions: (...a: unknown[]) => mockOption(...a) as unknown,
    commitStaffing: (...a: unknown[]) => mockCommit(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import StaffingCommitPanel from './StaffingCommitPanel';
import { announceStepChanged } from './stepChanged';

const options = [{ id: 'u-1', name: 'Alice Ng', membership_number: '101', status: 'active' }];

const preview = (overrides: Partial<StaffingCommitPreview> = {}): StaffingCommitPreview => ({
  counts: {
    shifts: 2294,
    shift_seats: 3413,
    events: 9517,
    upcoming_events: 15,
    check_ins: 1035,
    outreach_seats: 94,
    assigned_unfilled: 0,
  },
  hours_match: {
    matched: 0,
    signups_without_hours: 0,
    hours_without_signup: 0,
    signups_without_hours_examples: [],
    hours_without_signup_examples: [],
  },
  skipped: { no_event: 12663, title_undecided: 15876, unfilled: 3128, activity_left_out: 0 },
  unfilled_seats: 3128,
  include_unstaffed: true,
  members: [],
  member_options: options,
  can_commit: true,
  result: null,
  ...overrides,
});

const unfilled: StaffingUnfilledView = {
  items: [
    {
      line_number: 4,
      date: '2016-05-02',
      activity: 'LA106 Day Staff',
      title: 'Technician',
      maps_to: 'Firefighter',
      required: false,
      assigned_user_id: null,
    },
  ],
  total: 1,
  assigned: 0,
  member_options: options,
};

describe('StaffingCommitPanel', () => {
  beforeEach(() => {
    for (const mock of [mockPreview, mockUnfilled, mockAssign, mockMembers, mockOption, mockCommit]) {
      mock.mockReset();
    }
    mockPreview.mockResolvedValue(preview());
    mockUnfilled.mockResolvedValue(unfilled);
    mockAssign.mockResolvedValue({ ...unfilled, assigned: 1 });
    mockMembers.mockResolvedValue(preview());
    mockOption.mockResolvedValue(preview({ include_unstaffed: false }));
    mockCommit.mockResolvedValue(
      preview({ result: { shifts_filled: 12, seats_added: 3238, events_created: 9517, already_imported: 0 } })
    );
  });

  it('says what would be written and what is left out', async () => {
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);
    expect(await screen.findByText(/3,413 crew seats on 2,294 shifts/)).toBeInTheDocument();
    expect(
      screen.getByText(/9,517 calendar events \(15 upcoming\), 1,035 check-ins and 94 outreach roles/)
    ).toBeInTheDocument();
    expect(screen.getByText('12,663 seats name an event the export does not have')).toBeInTheDocument();
    expect(screen.getByText('3,128 seats are unfilled with nobody assigned')).toBeInTheDocument();
    expect(screen.queryByText(/activity you left out/)).not.toBeInTheDocument();
    expect(mockUnfilled).toHaveBeenCalledWith('hist-1', { offset: 0, limit: 25 });
  });

  it('shows how the seats pair with the hours, and what pairs with nothing', async () => {
    mockPreview.mockResolvedValue(
      preview({
        hours_match: {
          matched: 2140,
          signups_without_hours: 37,
          hours_without_signup: 12,
          signups_without_hours_examples: [
            { date: '2016-05-03', activity: 'A106E NS', title: 'Driver', member: 'Alice Ng' },
          ],
          hours_without_signup_examples: [
            {
              date: '2016-05-03',
              start: '2016-05-03T12:00:00+00:00',
              end: '2016-05-03T18:00:00+00:00',
              member: 'Bob Diaz',
            },
          ],
        },
      })
    );
    const user = userEvent.setup();
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);

    const section = await screen.findByRole('region', { name: 'Paired with the hours already imported' });
    expect(section).toHaveTextContent('2,140 seats paired with hours.');
    expect(section).toHaveTextContent('37 seats with no recorded time');
    expect(section).toHaveTextContent("12 hours entries on the roster's days with no seat");

    await user.click(within(section).getByRole('button', { name: /Seats with no hours \(first 1\)/ }));
    expect(section).toHaveTextContent('Alice Ng · Driver');
    await user.click(within(section).getByRole('button', { name: /Hours with no seat \(first 1\)/ }));
    expect(section).toHaveTextContent('Bob Diaz');
  });

  it('says what an upcoming event signs members up for, apart from check-ins', async () => {
    mockPreview.mockResolvedValue(preview({ counts: { events: 3, check_ins: 1, rsvps: 2, outreach_seats: 0 } }));
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);
    expect(
      await screen.findByText(/1 check-in, 2 sign-ups for upcoming events and 0 outreach roles/)
    ).toBeInTheDocument();
  });

  it('names what the last write left out', async () => {
    mockPreview.mockResolvedValue(
      preview({ result: { rsvps: 2, member_missing: 3, seats_left_open_not_cleared: 1, already_on_shift: 4 } })
    );
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);
    expect(
      await screen.findByText(
        'Last written: 2 sign-ups for upcoming events, 4 already in their seat. ' +
          'Not written: 3 seats whose member is not in the department, ' +
          '1 seat left open because its member was not cleared to staff or on leave.'
      )
    ).toBeInTheDocument();
  });

  it('says it could not be read, rather than that it is still working', async () => {
    mockPreview.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);

    expect(await screen.findByRole('alert')).toHaveTextContent('What the roster would write could not be read.');
    expect(screen.queryByText(/Working out/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/3,413 crew seats on 2,294 shifts/)).toBeInTheDocument();
  });

  it('reads the roster again after another step is undone', async () => {
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);
    await screen.findByText(/3,413 crew seats on 2,294 shifts/);

    mockPreview.mockResolvedValue(preview({ counts: { shifts: 1, shift_seats: 2 } }));
    act(() => announceStepChanged('shifts'));

    expect(await screen.findByText(/2 crew seats on 1 shift\./)).toBeInTheDocument();
  });

  it('assigns a member to an unfilled seat', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);
    await user.selectOptions(await screen.findByLabelText('Technician → Firefighter'), 'u-1');

    await waitFor(() => expect(mockAssign).toHaveBeenCalledWith('hist-1', { '4': 'u-1' }, { offset: 0, limit: 25 }));
  });

  it('can leave events with no seats off the calendar', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);
    await user.click(await screen.findByLabelText('Add events with no seats to the calendar too'));

    await waitFor(() => expect(mockOption).toHaveBeenCalledWith('hist-1', { include_unstaffed: false }));
  });

  it('says which seats other time backs, and where officers settle the rest', async () => {
    mockPreview.mockResolvedValue(
      preview({
        counts: { ...preview().counts, unconfirmed_signups: 9 },
        hours_match: { ...preview().hours_match, signups_without_hours: 32, backed_by_other_time: 5, to_review: 32 },
      })
    );
    const user = userEvent.setup();
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);

    const section = await screen.findByRole('region', { name: 'Paired with the hours already imported' });
    expect(section).toHaveTextContent('5 seats backed by other recorded time');
    expect(section).toHaveTextContent('32 past sign-ups will not count as attended until an officer settles them.');
    expect(within(section).getByRole('link', { name: 'Scheduling Administration' })).toHaveAttribute(
      'href',
      '/scheduling/admin/signup-reviews'
    );
    expect(within(section).getByRole('link', { name: 'Events Administration' })).toHaveAttribute(
      'href',
      '/events/admin?tab=signup_reviews'
    );
    expect(screen.getByText(/9 sign-ups not confirmed as attended/)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /The events sheet lists who attended/ }));
    await waitFor(() => expect(mockOption).toHaveBeenCalledWith('hist-1', { signups_are_attendance: true }));
  });

  it('waits for the members to be decided', async () => {
    mockPreview.mockResolvedValue(
      preview({
        can_commit: false,
        members: [
          {
            key: 'number:999',
            display_name: 'Zed Quinn',
            membership_number: '999',
            status: 'unmatched',
            reason: '',
            candidate_ids: [],
            new_first_name: '',
            new_last_name: '',
            row_count: 3,
          },
        ],
      })
    );
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);
    expect(await screen.findByText(/Members \(1 to decide\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Write the roster' })).toBeDisabled();
  });

  it('writes the roster only after confirmation', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StaffingCommitPanel importId="hist-1" />);
    await user.click(await screen.findByRole('button', { name: 'Write the roster' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('No hours are credited');
    // Nothing is deleted, so the dialog is not drawn as a deletion.
    expect(within(dialog).getByRole('button', { name: 'Write the roster' })).toHaveClass('bg-blue-800');
    await user.click(within(dialog).getByRole('button', { name: 'Write the roster' }));

    await waitFor(() => expect(mockCommit).toHaveBeenCalledWith('hist-1'));
    expect(
      await screen.findByText(/12 existing shifts filled, 3,238 crew seats added, 9,517 calendar events created/)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Write again' })).toBeInTheDocument();
  });
});
