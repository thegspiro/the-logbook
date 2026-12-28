import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';

const list = vi.fn();
const members = vi.fn();
const settle = vi.fn();
const recordTime = vi.fn();
const markCovered = vi.fn();
const reopen = vi.fn();
vi.mock('../../services/signupReviewService', () => ({
  signupReviewService: {
    list: (...a: unknown[]) => list(...a) as unknown,
    members: (...a: unknown[]) => members(...a) as unknown,
    settle: (...a: unknown[]) => settle(...a) as unknown,
    recordTime: (...a: unknown[]) => recordTime(...a) as unknown,
    markCovered: (...a: unknown[]) => markCovered(...a) as unknown,
    reopen: (...a: unknown[]) => reopen(...a) as unknown,
  },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../stores/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'officer' } }),
}));

import SignupReviewList from './SignupReviewList';

const signup = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  kind: 'shift',
  status: 'open',
  member_id: 'bob',
  member: 'Bob Diaz',
  activity: 'LA106 Day Staff',
  title: 'Driver',
  starts_at: '2026-05-02T12:00:00Z',
  ends_at: '2026-05-02T22:00:00Z',
  has_times: true,
  ...over,
});
const pageOf = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items,
  total: items.length,
  older: 0,
  members: [{ id: 'bob', name: 'Bob Diaz' }],
  ...over,
});

const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'Settle Bob Diaz, LA106 Day Staff' }));
  return screen.findByRole('dialog');
};

describe('SignupReviewList', () => {
  beforeEach(() => {
    for (const mock of [list, members, settle, recordTime, markCovered, reopen]) mock.mockReset();
    list.mockResolvedValue(pageOf([signup(), signup({ id: 'r2', activity: 'A106E NS' })]));
    members.mockResolvedValue([
      { id: 'alice', name: 'Alice Ng' },
      { id: 'bob', name: 'Bob Diaz' },
    ]);
    settle.mockResolvedValue(1);
    recordTime.mockResolvedValue(undefined);
    markCovered.mockResolvedValue(undefined);
    reopen.mockResolvedValue(undefined);
  });

  it('asks for the open sign-ups of its kind and says how many older ones are hidden', async () => {
    list.mockResolvedValue(pageOf([signup()], { older: 41 }));
    renderWithRouter(<SignupReviewList kind="shift" />);

    expect(await screen.findByText(/41 more older than 18 months/)).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'shift', view: 'open', include_older: undefined, offset: 0 })
    );
    expect(screen.getByText(/8:00 AM to 6:00 PM/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Include older than 18 months' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ include_older: true })));
  });

  it('records the time, starting from the times they signed up for', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SignupReviewList kind="shift" />);
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole('radio', { name: /They were there/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(recordTime).toHaveBeenCalledTimes(1));
    const [id, start, end, note] = (recordTime.mock.calls[0] ?? []) as [string, string, string, string?];
    expect([id, new Date(start).toISOString(), new Date(end).toISOString(), note]).toEqual([
      'r1',
      '2026-05-02T12:00:00.000Z',
      '2026-05-02T22:00:00.000Z',
      undefined,
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('suggests no time when the import gave only a date', async () => {
    list.mockResolvedValue(pageOf([signup({ has_times: false })]));
    const user = userEvent.setup();
    renderWithRouter(<SignupReviewList kind="shift" />);
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole('radio', { name: /They were there/ }));
    expect(within(dialog).getByLabelText('Started')).toHaveValue('');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter when they started and finished.');
    expect(recordTime).not.toHaveBeenCalled();
  });

  it('does not let an officer record their own time', async () => {
    list.mockResolvedValue(pageOf([signup({ member_id: 'officer' })]));
    renderWithRouter(<SignupReviewList kind="shift" />);
    const dialog = await openDialog(userEvent.setup());
    expect(within(dialog).getByRole('radio', { name: /They were there/ })).toBeDisabled();
  });

  it('moves a covered sign-up to another member', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SignupReviewList kind="shift" />);
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole('radio', { name: /Somebody else covered it/ }));
    const picker = within(dialog).getByLabelText('Who covered it');
    await waitFor(() => expect(picker).toBeEnabled());
    expect(within(picker).queryByRole('option', { name: 'Bob Diaz' })).not.toBeInTheDocument();
    await user.selectOptions(picker, 'alice');
    await user.type(within(dialog).getByLabelText('Note (optional)'), 'Swapped');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(markCovered).toHaveBeenCalledWith('r1', 'alice', 'Swapped'));
  });

  it('shows why an answer was refused and keeps the dialog', async () => {
    settle.mockRejectedValueOnce(new Error('This sign-up is already settled.'));
    const user = userEvent.setup();
    renderWithRouter(<SignupReviewList kind="shift" />);
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('radio', { name: /They did not attend/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('already settled');
  });

  it('settles a page at once after asking', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SignupReviewList kind="shift" />);
    const absent = await screen.findByRole('button', { name: 'Did not attend' });
    expect(absent).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: 'Select this page' }));
    await user.click(absent);
    const ask = await screen.findByRole('dialog');
    expect(settle).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole('button', { name: 'Did not attend' }));

    await waitFor(() => expect(settle).toHaveBeenCalledWith(['r1', 'r2'], 'absent'));
  });

  it('shows an answer and takes it back', async () => {
    list.mockResolvedValue(
      pageOf([
        signup({
          status: 'covered',
          covered_by: 'Alice Ng',
          resolved_by: 'Dana Cole',
          resolved_at: '2026-12-28T15:00:00Z',
        }),
      ])
    );
    const user = userEvent.setup();
    renderWithRouter(<SignupReviewList kind="shift" />);
    await user.click(await screen.findByRole('button', { name: 'Settled' }));
    expect(await screen.findByText(/Covered by Alice Ng, by Dana Cole/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Take back the answer for Bob Diaz/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Take it back' }));
    await waitFor(() => expect(reopen).toHaveBeenCalledWith('r1'));
  });
});
