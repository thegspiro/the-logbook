/**
 * TierAdvancementsPage — the members an officer confirms at a tier.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { TierAdvancement, TierAdvancements } from '../../../types/user';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  confirm: vi.fn(),
  defer: vi.fn(),
  resume: vi.fn(),
  checkPermission: vi.fn(),
}));

vi.mock('../../../services/api', () => ({
  memberStatusService: {
    getTierAdvancements: (...a: unknown[]) => mocks.list(...a) as unknown,
    confirmTierAdvancement: (...a: unknown[]) => mocks.confirm(...a) as unknown,
    deferTierAdvancement: (...a: unknown[]) => mocks.defer(...a) as unknown,
    resumeTierAdvancement: (...a: unknown[]) => mocks.resume(...a) as unknown,
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (pick: (state: { checkPermission: typeof mocks.checkPermission }) => unknown) =>
    pick({ checkPermission: mocks.checkPermission }),
}));

import TierAdvancementsPage from './TierAdvancementsPage';

const member = (user_id: string, name: string, extra: Partial<TierAdvancement> = {}): TierAdvancement => ({
  user_id,
  name,
  membership_number: null,
  current_tier: 'Senior',
  tier_id: 'life',
  tier_name: 'Life',
  years_required: 20,
  credited_years: 24,
  hire_date: '2002-05-01',
  deferral: null,
  ...extra,
});
const answer = (members: TierAdvancement[], has_confirmed_tier = true): TierAdvancements => ({
  as_of: '2026-12-26',
  has_confirmed_tier,
  members,
});

describe('TierAdvancementsPage', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.list.mockResolvedValue(answer([member('u1', 'Pat Lee')]));
    mocks.confirm.mockResolvedValue(undefined);
    mocks.defer.mockResolvedValue(undefined);
    mocks.resume.mockResolvedValue(undefined);
    mocks.checkPermission.mockReturnValue(false);
  });

  it('confirms a member with the date of the vote and a note, then reads the list again', async () => {
    renderWithRouter(<TierAdvancementsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm Life for Pat Lee' }));

    const dialog = screen.getByRole('dialog');
    const date = within(dialog).getByLabelText(/Date granted/);
    expect(date).toHaveValue('2026-12-26');
    fireEvent.change(date, { target: { value: '2026-11-10' } });
    await userEvent.type(within(dialog).getByLabelText(/Note/), 'Annual meeting');
    mocks.list.mockResolvedValue(answer([]));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm Life' }));

    expect(mocks.confirm).toHaveBeenCalledWith('u1', {
      tier_id: 'life',
      granted_on: '2026-11-10',
      note: 'Annual meeting',
    });
    expect(await screen.findByText('Nobody is waiting')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['2026-12-27', /in the future/],
    ['2002-04-30', /before their hire date/],
    ['', /Enter the date/],
  ])('will not send the date %s', async (value, reason) => {
    renderWithRouter(<TierAdvancementsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm Life for Pat Lee' }));
    fireEvent.change(screen.getByLabelText(/Date granted/), { target: { value } });

    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm Life' })).toBeDisabled();
  });

  it('keeps the dialog open with the reason when the server refuses', async () => {
    mocks.confirm.mockRejectedValue(new Error('Pat Lee is no longer waiting for this tier.'));
    renderWithRouter(<TierAdvancementsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm Life for Pat Lee' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm Life' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('no longer waiting');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('sets a member aside without a date', async () => {
    renderWithRouter(<TierAdvancementsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Not now for Pat Lee' }));
    expect(screen.queryByLabelText(/Date granted/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Set aside' }));

    await waitFor(() => expect(mocks.defer).toHaveBeenCalledWith('u1', { tier_id: 'life', note: undefined }));
  });

  it.each([
    [false, /voting wait for this tier counts from today/],
    [true, /Use the date of the vote/],
  ])('says what an earlier date does when managing elections is %s', async (allowed, words) => {
    mocks.checkPermission.mockReturnValue(allowed);
    renderWithRouter(<TierAdvancementsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm Life for Pat Lee' }));
    fireEvent.change(screen.getByLabelText(/Date granted/), { target: { value: '2026-11-10' } });

    expect(screen.getByText(words)).toBeInTheDocument();
    expect(mocks.checkPermission).toHaveBeenCalledWith('elections.manage');
  });

  it('asks before Cancel throws away what was typed', async () => {
    renderWithRouter(<TierAdvancementsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Not now for Pat Lee' }));
    await userEvent.type(screen.getByLabelText(/Reason/), 'Waiting on the vote');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText(/Reason/)).toHaveValue('Waiting on the vote');
  });

  it('lists the ones set aside with who and why, and puts one back', async () => {
    mocks.list.mockResolvedValue(
      answer([
        member('u2', 'Sam Roe', {
          deferral: { note: 'Waiting on the vote', by_name: 'Chief Ruiz', deferred_at: '2026-12-01T03:00:00Z' },
        }),
      ])
    );
    renderWithRouter(<TierAdvancementsPage />);

    const aside = await screen.findByRole('region', { name: 'Set aside' });
    // 03:00Z on the 1st is still the evening of the 30th in New York.
    expect(aside).toHaveTextContent(/by Chief Ruiz on .*30.*Waiting on the vote/);
    expect(screen.queryByRole('button', { name: /^Confirm/ })).not.toBeInTheDocument();
    await userEvent.click(within(aside).getByRole('button', { name: 'Put back Sam Roe' }));
    expect(mocks.resume).toHaveBeenCalledWith('u2', 'life');
  });

  it('shows hours and calls beside the years when the tier asks for them', async () => {
    mocks.list.mockResolvedValue(
      answer([
        member('u1', 'Pat Doe', {
          credited_years: 4,
          hours_required: 5000,
          credited_hours: 5210.5,
          calls_required: 800,
          credited_calls: 640,
          criteria_match: 'any',
        }),
      ])
    );
    renderWithRouter(<TierAdvancementsPage />);
    expect(
      await screen.findByText('4 of 20 years · 5,210.5 of 5,000 hours · 640 of 800 calls (any one is enough)')
    ).toBeInTheDocument();
  });

  it('says so when no tier on the ladder needs confirming', async () => {
    mocks.list.mockResolvedValue(answer([], false));
    renderWithRouter(<TierAdvancementsPage />);
    expect(await screen.findByText('No tier needs confirming')).toBeInTheDocument();
  });

  it('offers another try when the list cannot be loaded', async () => {
    mocks.list.mockRejectedValueOnce(new Error('offline'));
    renderWithRouter(<TierAdvancementsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Pat Lee')).toBeInTheDocument();
  });
});
