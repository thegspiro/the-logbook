/**
 * The confirming officers' list: who waits on them, and each decision.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ClearanceWaitingItem, ClearanceWaitingMember } from '../../../types/staffingClearance';

const service = vi.hoisted(() => ({
  waiting: vi.fn(),
  confirmLapse: vi.fn(),
  dismissLapse: vi.fn(),
  endHold: vi.fn(),
  toldInPerson: vi.fn(),
}));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const checkPermission = vi.hoisted(() => vi.fn());

vi.mock('../../../services/staffingClearanceService', () => ({ staffingClearanceService: service }));
vi.mock('react-hot-toast', () => ({ default: toasts }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({ checkPermission }),
}));

import ClearancePage from './ClearancePage';

const item = (extra: Partial<ClearanceWaitingItem>): ClearanceWaitingItem => ({
  hold_id: 'h1',
  reason: 'out_of_compliance',
  state: 'warned',
  label: 'CPR certification',
  lapses_on: '2026-12-01',
  warned_at: '2026-11-01T17:00:00Z',
  grace_ends_on: '2026-12-15',
  ...extra,
});
const member = (extra: Partial<ClearanceWaitingMember>): ClearanceWaitingMember => ({
  user_id: 'u1',
  member_name: 'Sam Rider',
  future_shifts: 0,
  ready: false,
  can_decide: true,
  items: [item({})],
  ...extra,
});
const change = (cleared: boolean, email_sent = true) => ({ clearance: { cleared }, email_sent, shifts_released: 0 });
const group = (name: RegExp) => screen.findByRole('region', { name });

describe('ClearancePage', () => {
  beforeEach(() => {
    for (const mock of [...Object.values(service), ...Object.values(toasts), checkPermission]) mock.mockReset();
    checkPermission.mockReturnValue(false);
    service.waiting.mockResolvedValue([]);
  });

  it('puts first whoever needs an officer: a proposal, a fix, or a warning that reached nobody', async () => {
    service.waiting.mockResolvedValue([
      member({ user_id: 'a', member_name: 'Warned Member' }),
      member({ user_id: 'b', member_name: 'Proposed Member', items: [item({ state: 'proposed' })] }),
      member({ user_id: 'c', member_name: 'Held Member', items: [item({ state: 'in_effect' })] }),
      member({
        user_id: 'd',
        member_name: 'Fixed Member',
        ready: true,
        items: [item({ state: 'in_effect', fixed_at: '2026-12-20T17:00:00Z' })],
      }),
      member({
        user_id: 'e',
        member_name: 'Untold Member',
        items: [item({ warned_at: null, grace_ends_on: null })],
      }),
    ]);
    renderWithRouter(<ClearancePage />);

    const names = (region: HTMLElement) => within(region).getAllByRole('heading', { level: 3 });
    expect(names(await group(/^Waiting for an officer \(3\)/)).map((h) => h.textContent)).toEqual([
      'Proposed Member',
      'Fixed Member',
      'Untold Member',
    ]);
    expect(names(await group(/^Not cleared \(1\)/)).map((h) => h.textContent)).toEqual(['Held Member']);
    expect(names(await group(/^Warned \(1\)/)).map((h) => h.textContent)).toEqual(['Warned Member']);
  });

  it('marks a member not cleared, says how many shifts they lose, and reloads', async () => {
    service.waiting.mockResolvedValue([member({ future_shifts: 2, items: [item({ state: 'proposed' })] })]);
    service.confirmLapse.mockResolvedValue(change(false));
    const user = userEvent.setup();
    renderWithRouter(<ClearancePage />);

    await user.click(await screen.findByRole('button', { name: 'Mark not cleared: CPR certification, Sam Rider' }));
    const dialog = screen.getByRole('dialog', { name: 'Mark Sam Rider not cleared to staff' });
    expect(dialog).toHaveTextContent('They are taken off 2 shifts that have not started.');
    await user.type(within(dialog).getByLabelText(/Message to the member/), 'Class is Tuesday.');
    await user.click(within(dialog).getByRole('button', { name: 'Mark not cleared and email them' }));

    await waitFor(() => expect(service.confirmLapse).toHaveBeenCalledWith('u1', 'h1', { note: 'Class is Tuesday.' }));
    expect(toasts.success).toHaveBeenCalledWith('Marked not cleared. Sam Rider was emailed.');
    expect(service.waiting).toHaveBeenCalledTimes(2);
  });

  it('asks the officer to tell the member when the email did not go out', async () => {
    service.waiting.mockResolvedValue([member({ items: [item({ state: 'proposed' })] })]);
    service.confirmLapse.mockResolvedValue(change(false, false));
    const user = userEvent.setup();
    renderWithRouter(<ClearancePage />);

    await user.click(await screen.findByRole('button', { name: /^Mark not cleared/ }));
    await user.click(screen.getByRole('button', { name: 'Mark not cleared and email them' }));

    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        'Marked not cleared. The email to Sam Rider did not go out, so please tell them yourself.'
      )
    );
  });

  it('shows why the server refused, and keeps the dialog open', async () => {
    service.waiting.mockResolvedValue([member({ items: [item({ state: 'proposed' })] })]);
    service.confirmLapse.mockRejectedValue(new Error('The member has fixed this since it was proposed.'));
    const user = userEvent.setup();
    renderWithRouter(<ClearancePage />);

    await user.click(await screen.findByRole('button', { name: /^Mark not cleared/ }));
    await user.click(screen.getByRole('button', { name: 'Mark not cleared and email them' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('has fixed this since');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('keeps a member cleared despite the lapse', async () => {
    service.waiting.mockResolvedValue([member({})]);
    service.dismissLapse.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderWithRouter(<ClearancePage />);

    await user.click(await screen.findByRole('button', { name: /^Keep them cleared/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep them cleared' }));

    await waitFor(() => expect(service.dismissLapse).toHaveBeenCalledWith('u1', 'h1', { note: null }));
    expect(toasts.success).toHaveBeenCalledWith('Sam Rider stays cleared to staff.');
  });

  it('confirms a fix, and says so when something else still holds them', async () => {
    service.waiting.mockResolvedValue([
      member({ ready: true, items: [item({ state: 'in_effect', fixed_at: '2026-12-20T17:00:00Z' })] }),
    ]);
    service.endHold.mockResolvedValue(change(false));
    const user = userEvent.setup();
    renderWithRouter(<ClearancePage />);

    await user.click(await screen.findByRole('button', { name: /^This is resolved/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm and email them' }));

    await waitFor(() => expect(service.endHold).toHaveBeenCalledWith('u1', 'h1', { note: null }));
    expect(toasts.success).toHaveBeenCalledWith(
      'Reason resolved, but something else still holds them. Sam Rider was emailed.'
    );
  });

  it('records that a member was told in person only once the officer says so', async () => {
    service.waiting.mockResolvedValue([member({ items: [item({ warned_at: null, grace_ends_on: null })] })]);
    service.toldInPerson.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderWithRouter(<ClearancePage />);

    expect(await screen.findByText(/Not told yet, because no email reached them/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^I told them myself/ }));
    await user.click(await screen.findByRole('button', { name: 'Not yet' }));
    expect(service.toldInPerson).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /^I told them myself/ }));
    await user.click(await screen.findByRole('button', { name: 'Yes, I told them' }));
    await waitFor(() => expect(service.toldInPerson).toHaveBeenCalledWith('u1', 'h1'));
  });

  it('offers no decision about yourself', async () => {
    service.waiting.mockResolvedValue([member({ can_decide: false, items: [item({ state: 'proposed' })] })]);
    renderWithRouter(<ClearancePage />);
    expect(await screen.findByText(/another officer has to decide it/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says when nobody is waiting, and links the settings only for someone who can change them', async () => {
    const { unmount } = renderWithRouter(<ClearancePage />);
    expect(await screen.findByText('Nobody is waiting')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Members Settings' })).not.toBeInTheDocument();
    unmount();

    checkPermission.mockImplementation((permission: string) => permission === 'members.manage');
    renderWithRouter(<ClearancePage />);
    expect(await screen.findByRole('link', { name: 'Members Settings' })).toHaveAttribute(
      'href',
      '/members/admin/settings/clearance'
    );
  });

  it('says the list did not load, rather than that nobody is waiting', async () => {
    service.waiting.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<ClearancePage />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Nobody is waiting')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nobody is waiting')).toBeInTheDocument();
  });
});
