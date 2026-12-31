/**
 * A member's clearance to staff on their profile: who sees the reason, and an
 * officer marking them not cleared or clearing them again.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { MemberClearance } from '../../types/staffingClearance';

const get = vi.fn();
const getSettings = vi.fn();
const markNotCleared = vi.fn();
const endHold = vi.fn();
const success = vi.fn();
const failure = vi.fn();

vi.mock('../../services/staffingClearanceService', () => ({
  staffingClearanceService: {
    get: (...a: unknown[]) => get(...a) as unknown,
    markNotCleared: (...a: unknown[]) => markNotCleared(...a) as unknown,
    endHold: (...a: unknown[]) => endHold(...a) as unknown,
  },
}));
vi.mock('../../services/userServices', () => ({
  organizationService: { getSettings: (...args: unknown[]) => getSettings(...args) as unknown },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]) => success(...a) as unknown,
    error: (...a: unknown[]) => failure(...a) as unknown,
  },
}));

import { ClearanceSection } from './ClearanceSection';

const CLEARED: MemberClearance = {
  applies: true,
  cleared: true,
  can_see_reason: true,
  can_change: true,
  can_add: true,
  reasons: [],
  stops: [],
  holds: [],
  lapses: [],
};
const HELD: MemberClearance = {
  ...CLEARED,
  cleared: false,
  reasons: ['out_of_compliance'],
  stops: ['training_seats'],
  holds: [
    {
      id: 'hold-1',
      reason: 'out_of_compliance',
      state: 'in_effect',
      note: 'CPR card lapsed on December 1.',
      effective_at: '2026-12-27T17:00:00Z',
      placed_by_name: 'Dana Chief',
    },
  ],
};

const show = (isSelf = false) =>
  renderWithRouter(<ClearanceSection userId="u1" memberName="Sam Rider" isSelf={isSelf} tz="America/New_York" />);

describe('ClearanceSection', () => {
  beforeEach(() => {
    getSettings.mockReset();
    getSettings.mockResolvedValue({
      clearance: {
        stops: {
          in_training: { training_seats: false, events: false },
          officer_decision: { training_seats: true, events: true, store_orders: true },
        },
      },
    });
    for (const mock of [get, markNotCleared, endHold, success, failure]) mock.mockReset();
    get.mockResolvedValue(structuredClone(CLEARED));
  });

  describe('what each person sees', () => {
    it('tells the member why, who said so and what they can still do, with no buttons', async () => {
      get.mockResolvedValue({ ...structuredClone(HELD), can_change: false, can_add: false });
      show(true);
      expect(await screen.findByText('Not cleared to staff')).toBeInTheDocument();
      expect(screen.getByText('Out of compliance')).toBeInTheDocument();
      expect(screen.getByText('CPR card lapsed on December 1.')).toBeInTheDocument();
      expect(screen.getByText(/Dana Chief, .*2026/)).toBeInTheDocument();
      expect(screen.getByText(/You can still sign in and sign up for classes/)).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('tells the member what else their department stops', async () => {
      get.mockResolvedValue({ ...HELD, can_change: false, stops: ['store_orders', 'training_seats'] });
      show(true);
      expect(
        await screen.findByText(/you also cannot ride in a training seat or place a store order\./)
      ).toBeInTheDocument();
    });

    it('does not send a member who is only on leave to an officer', async () => {
      get.mockResolvedValue({
        ...CLEARED,
        cleared: false,
        can_change: false,
        reasons: ['on_leave'],
        stops: ['shift_signup'],
        leave_start: '2026-12-20',
      });
      show(true);
      expect(await screen.findByText(/you also cannot sign up for a shift during the leave\./)).toBeInTheDocument();
      expect(screen.queryByText(/Each reason above has to be resolved/)).not.toBeInTheDocument();
    });

    it('names no officer for what the department rule did', async () => {
      const recruit = {
        id: 'hold-2',
        reason: 'in_training' as const,
        effective_at: '2026-12-01T17:00:00Z',
        placed_by_name: null,
        automatic: true,
      };
      get.mockResolvedValue({
        ...CLEARED,
        cleared: false,
        can_change: false,
        reasons: ['in_training'],
        holds: [
          { ...recruit, state: 'in_effect' },
          {
            ...recruit,
            id: 'hold-3',
            state: 'ended',
            ended_at: '2026-12-20T17:00:00Z',
            fixed_at: '2026-12-20T17:00:00Z',
            end_note: 'Completed Recruit School',
          },
        ],
      });
      show(true);
      expect(await screen.findByText(/^Set when they joined, .*2026/)).toBeInTheDocument();
      expect(screen.getByText('Resolved automatically: Completed Recruit School')).toBeInTheDocument();
    });

    it('says what lapsed and that a fix is waiting for an officer', async () => {
      get.mockResolvedValue({
        ...HELD,
        holds: [{ ...HELD.holds[0], label: 'CPR certification', fixed_at: '2026-12-29T17:00:00Z' }],
      });
      show(true);
      expect(await screen.findByText('CPR certification')).toBeInTheDocument();
      expect(screen.getByText(/Fixed on .*29.*2026\. An officer has to confirm it\./)).toBeInTheDocument();
    });

    it('warns a cleared member what to fix and by when', async () => {
      get.mockResolvedValue({
        ...CLEARED,
        can_change: false,
        lapses: [
          {
            id: 'lapse-1',
            state: 'warned',
            label: 'CPR certification',
            lapses_on: '2027-01-10',
            warned_at: '2026-12-27T17:00:00Z',
            grace_ends_on: '2027-01-24',
          },
        ],
      });
      show(true);
      expect(await screen.findByRole('heading', { name: 'Fix these to stay cleared' })).toBeInTheDocument();
      expect(screen.getByText('Good through Jan 10, 2027.')).toBeInTheDocument();
      expect(screen.getByText(/asked to decide if it is not fixed by Jan 24, 2027/)).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('sends an officer to the page where a lapse is decided', async () => {
      get.mockResolvedValue({
        ...CLEARED,
        lapses: [{ id: 'lapse-1', state: 'proposed', label: 'CPR certification', warned_at: '2026-12-01T17:00:00Z' }],
      });
      show();
      expect(await screen.findByText(/The time to fix it has run out/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Clearance to Staff page/ })).toHaveAttribute(
        'href',
        '/members/admin/clearance'
      );
    });

    it('tells a colleague only that they are not cleared', async () => {
      get.mockResolvedValue({
        ...CLEARED,
        cleared: false,
        can_see_reason: false,
        can_change: false,
        can_add: false,
      });
      show();
      expect(await screen.findByText('Not cleared to staff')).toBeInTheDocument();
      expect(screen.queryByRole('list')).not.toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it.each([
      [
        'a colleague, when the member is cleared',
        { ...CLEARED, can_see_reason: false, can_change: false, can_add: false },
      ],
      [
        'anyone, for a member who is not operational',
        { ...CLEARED, applies: false, can_change: false, can_add: false },
      ],
    ])('shows nothing to %s', async (_who, answer) => {
      get.mockResolvedValue(answer);
      show();
      await waitFor(() => expect(get).toHaveBeenCalledWith('u1'));
      expect(screen.queryByText(/cleared to staff/i)).not.toBeInTheDocument();
    });

    it('lets a reason be ended, not added, once the member is not operational', async () => {
      get.mockResolvedValue({ ...structuredClone(HELD), can_add: false });
      show();
      expect(await screen.findByRole('button', { name: 'This is resolved' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add another reason' })).not.toBeInTheDocument();
    });

    it('gives the leave dates, and no button to end a leave here', async () => {
      get.mockResolvedValue({
        ...CLEARED,
        cleared: false,
        reasons: ['on_leave'],
        leave_start: '2026-12-20',
        leave_end: '2027-01-10',
      });
      show();
      expect(await screen.findByText(/Dec 20, 2026 to Jan 10, 2027/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'This is resolved' })).not.toBeInTheDocument();
    });

    it('says so when it cannot be loaded, and tries again', async () => {
      get.mockRejectedValueOnce(new Error('offline'));
      const user = userEvent.setup();
      show();
      expect(await screen.findByRole('alert')).toHaveTextContent('offline');
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('button', { name: 'Mark not cleared' })).toBeInTheDocument();
    });
  });

  describe('marking a member not cleared', () => {
    const open = async () => {
      const user = userEvent.setup();
      show();
      await user.click(await screen.findByRole('button', { name: 'Mark not cleared' }));
      await screen.findByRole('dialog');
      return user;
    };

    it('says what the department stops for the reason chosen', async () => {
      get.mockResolvedValue(structuredClone(CLEARED));
      const user = await open();
      await user.selectOptions(screen.getByLabelText(/^Reason/), 'officer_decision');
      expect(
        await screen.findByText(
          /cannot ride in a training seat, attend events other than training or place a store order\./
        )
      ).toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText(/^Reason/), 'in_training');
      expect(screen.getByText(/They can still ride in a training seat/)).toBeInTheDocument();
    });

    it('will not send without a reason and a message', async () => {
      const user = await open();
      await user.click(screen.getByRole('button', { name: 'Mark not cleared and email them' }));
      expect(screen.getByText('Choose a reason.')).toBeInTheDocument();
      expect(screen.getByText('Say why, so the member can be told.')).toBeInTheDocument();
      expect(markNotCleared).not.toHaveBeenCalled();
    });

    it('saves, shows the new standing and says how many shifts were given back', async () => {
      markNotCleared.mockResolvedValue({ clearance: HELD, email_sent: true, shifts_released: 2 });
      const user = await open();
      await user.selectOptions(screen.getByLabelText(/^Reason/), 'out_of_compliance');
      await user.type(screen.getByLabelText(/^Message to the member/), '  CPR card lapsed.  ');
      await user.click(screen.getByRole('button', { name: 'Mark not cleared and email them' }));

      expect(await screen.findByText('Not cleared to staff')).toBeInTheDocument();
      expect(markNotCleared).toHaveBeenCalledWith('u1', { reason: 'out_of_compliance', note: 'CPR card lapsed.' });
      expect(success).toHaveBeenCalledWith('Marked not cleared, and taken off 2 shifts. Sam Rider was emailed.');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('asks the officer to tell the member when the email did not go out', async () => {
      markNotCleared.mockResolvedValue({ clearance: HELD, email_sent: false, shifts_released: 0 });
      const user = await open();
      await user.selectOptions(screen.getByLabelText(/^Reason/), 'officer_decision');
      await user.type(screen.getByLabelText(/^Message to the member/), 'See me.');
      await user.click(screen.getByRole('button', { name: 'Mark not cleared and email them' }));
      await waitFor(() =>
        expect(failure).toHaveBeenCalledWith(
          'Marked not cleared. The email to Sam Rider did not go out, so please tell them yourself.'
        )
      );
      expect(success).not.toHaveBeenCalled();
    });

    it('keeps the message when the save is refused', async () => {
      markNotCleared.mockRejectedValue(new Error('This member is already not cleared for this reason.'));
      const user = await open();
      await user.selectOptions(screen.getByLabelText(/^Reason/), 'in_training');
      await user.type(screen.getByLabelText(/^Message to the member/), 'Recruit school.');
      await user.click(screen.getByRole('button', { name: 'Mark not cleared and email them' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('already not cleared');
      expect(screen.getByLabelText(/^Message to the member/)).toHaveValue('Recruit school.');
    });
  });

  describe('confirming a reason is resolved', () => {
    it('clears the member when it was the only one', async () => {
      get.mockResolvedValue(structuredClone(HELD));
      endHold.mockResolvedValue({ clearance: CLEARED, email_sent: true, shifts_released: 0 });
      const user = userEvent.setup();
      show();
      await user.click(await screen.findByRole('button', { name: 'This is resolved' }));
      await screen.findByRole('dialog', { name: 'Clear Sam Rider to staff' });
      await user.click(screen.getByRole('button', { name: 'Clear and email them' }));
      await waitFor(() => expect(success).toHaveBeenCalledWith('Cleared to staff. Sam Rider was emailed.'));
      expect(endHold).toHaveBeenCalledWith('u1', 'hold-1', { note: null });
    });

    it('says the member stays not cleared when another reason is left', async () => {
      get.mockResolvedValue({ ...structuredClone(HELD), reasons: ['on_leave', 'out_of_compliance'] });
      const user = userEvent.setup();
      show();
      await user.click(await screen.findByRole('button', { name: 'This is resolved' }));
      await screen.findByRole('dialog', { name: 'Confirm this is resolved' });
      expect(screen.getByText(/They stay not cleared until the other reasons end too/)).toBeInTheDocument();
    });
  });
});
