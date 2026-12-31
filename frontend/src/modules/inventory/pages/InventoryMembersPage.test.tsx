/**
 * Member Gear: the member list beside one member's gear, inside the
 * Quartermaster header whose queues and windows it uses.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { MemberInventorySummary, UserInventoryResponse } from '../../../services/eventServices';

const api = vi.hoisted(() => ({
  getMembersSummary: vi.fn(),
  getUserInventory: vi.fn(),
  getMemberSizePreferences: vi.fn(),
}));
const mockCheckPermission = vi.fn();
const mockGetOverdueReturns = vi.fn();
let station: { id: string; name: string; areas: string[] } | null = null;

vi.mock('../../../services/api', () => ({
  inventoryService: api,
  memberStatusService: { getOverduePropertyReturns: () => mockGetOverdueReturns() as unknown },
}));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { user: unknown; checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ user: { id: 'qm', station }, checkPermission: (p: string) => mockCheckPermission(p) as boolean }),
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../../../hooks/useRanks', () => ({
  useRanks: () => ({ formatRank: (code?: string | null) => (code === 'captain' ? 'Captain' : '') }),
}));
let liveUpdate: () => void = () => undefined;
vi.mock('../../../hooks/useInventoryWebSocket', () => ({
  useInventoryWebSocket: (options: { onEvent: () => void }) => {
    liveUpdate = options.onEvent;
  },
}));
vi.mock('../../../components/MemberIdScannerModal', () => ({
  MemberIdScannerModal: ({
    isOpen,
    onMemberIdentified,
  }: {
    isOpen: boolean;
    onMemberIdentified: (member: { userId: string; memberName: string }) => void;
  }) =>
    isOpen ? (
      <button onClick={() => onMemberIdentified({ userId: 'u-9', memberName: 'Sam Gone' })}>scan a card</button>
    ) : null,
}));
vi.mock('../components/SizePreferencesModal', () => ({
  SizePreferencesModal: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? <button onClick={onClose}>close sizes</button> : null,
}));

import InventoryMembersPage from './InventoryMembersPage';
import { InsideQuartermaster } from '../test/InsideQuartermaster';

const makeMember = (overrides: Partial<MemberInventorySummary> = {}): MemberInventorySummary => ({
  user_id: 'u-1',
  username: 'jdoe',
  first_name: 'Jane',
  last_name: 'Doe',
  full_name: 'Jane Doe',
  membership_number: 'M-100',
  rank: 'captain',
  station: 'Station 2',
  permanent_count: 1,
  checkout_count: 1,
  issued_count: 0,
  overdue_count: 1,
  total_items: 2,
  ...overrides,
});
const jane = makeMember();
const bob = makeMember({
  user_id: 'u-2',
  username: 'bsmith',
  first_name: 'Bob',
  last_name: 'Smith',
  full_name: 'Bob Smith',
  membership_number: 'M-200',
  overdue_count: 0,
  total_items: 5,
});
const gone = makeMember({ user_id: 'u-9', first_name: 'Sam', last_name: 'Gone', full_name: 'Sam Gone' });

const holding = (itemName: string): UserInventoryResponse => ({
  permanent_assignments: [
    {
      assignment_id: 'as-1',
      item_id: 'it-1',
      item_name: itemName,
      condition: 'good',
      assigned_date: '2026-01-01T00:00:00Z',
    },
  ],
  active_checkouts: [],
  issued_items: [],
});

const handOut = vi.fn();
const takeBack = vi.fn();

const reloadHeader = vi.fn(() => Promise.resolve());

const renderPage = (query = '', queues: Record<string, unknown[]> = {}, failedSources: string[] = []) => {
  window.history.replaceState({}, '', `/inventory/admin/members${query}`);
  return renderWithRouter(
    <InsideQuartermaster
      reload={reloadHeader}
      shell={{ handOut, takeBack }}
      queues={queues}
      failedSources={failedSources}
    >
      <InventoryMembersPage />
    </InsideQuartermaster>
  );
};

const list = () => screen.findByRole('list', { name: 'Members' });
const row = async (name: RegExp) => within(await list()).findByRole('link', { name });
const names = async () =>
  within(await list())
    .getAllByRole('link')
    .map((link) => link.textContent);

describe('InventoryMembersPage', () => {
  beforeEach(() => {
    for (const mock of [...Object.values(api), mockCheckPermission, mockGetOverdueReturns, handOut, takeBack]) {
      mock.mockReset();
    }
    api.getMembersSummary.mockResolvedValue({ members: [jane, bob], total: 2 });
    api.getUserInventory.mockResolvedValue(holding('Helmet'));
    api.getMemberSizePreferences.mockResolvedValue(null);
    mockCheckPermission.mockReturnValue(true);
    mockGetOverdueReturns.mockResolvedValue({ members: [] });
    station = null;
  });

  describe('the list', () => {
    it('says what each member holds, what is late, and what they are waiting for', async () => {
      renderPage('', {
        requests: [{ id: 'r-1', requester_id: 'u-2', item_name: 'Structural gloves', quantity: 1 }],
        returns: [{ id: 'b-1', requester_id: 'u-1', item_name: 'Coat', quantity_returning: 2 }],
      });
      expect(await row(/Jane Doe/)).toHaveTextContent('2 items · 1 overdue · Bringing 2 back');
      expect(await row(/Bob Smith/)).toHaveTextContent('5 items · Asked for Structural gloves');
    });

    it('reloads what members are waiting for, with the list, from its Refresh button', async () => {
      const user = userEvent.setup();
      renderPage();
      await row(/Jane Doe/);
      reloadHeader.mockClear();
      await user.click(screen.getByRole('button', { name: 'Refresh members' }));
      expect(reloadHeader).toHaveBeenCalledTimes(1);
      expect(api.getMembersSummary).toHaveBeenCalledTimes(2);
    });

    it('finds a member by name or number, without asking the server again', async () => {
      const user = userEvent.setup();
      renderPage();
      await row(/Jane Doe/);
      await user.type(screen.getByRole('searchbox'), 'm-200');
      expect(await names()).toEqual([expect.stringContaining('Bob Smith')]);
      expect(api.getMembersSummary).toHaveBeenCalledTimes(1);

      await user.type(screen.getByRole('searchbox'), 'x');
      expect(screen.getByText('No member matches that.')).toBeInTheDocument();
    });

    it('sorts by name until another order is chosen', async () => {
      const user = userEvent.setup();
      renderPage();
      expect((await names())[0]).toContain('Bob Smith');
      await user.selectOptions(screen.getByRole('combobox', { name: 'Sort members' }), 'overdue');
      expect((await names())[0]).toContain('Jane Doe');
    });

    it('reports a failed load and does not claim there are no members', async () => {
      const user = userEvent.setup();
      api.getMembersSummary.mockRejectedValueOnce(new Error('The member list response was not an array'));
      renderPage();
      expect(await screen.findByText('The member list response was not an array')).toBeInTheDocument();
      expect(screen.queryByText('There are no members to show.')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(await row(/Jane Doe/)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('stays on screen while a live update refreshes it', async () => {
      renderPage();
      await row(/Jane Doe/);
      api.getMembersSummary.mockReturnValue(new Promise(() => undefined));
      act(() => liveUpdate());
      expect(await row(/Jane Doe/)).toBeInTheDocument();
      expect(screen.queryByRole('status', { name: 'Loading members' })).not.toBeInTheDocument();
    });
  });

  describe('the member', () => {
    it('opens from the list with who they are and what they hold', async () => {
      const user = userEvent.setup();
      renderPage();
      expect(screen.getByText(/Choose a member to see what they hold/)).toBeInTheDocument();
      await user.click(await row(/Jane Doe/));

      expect(await screen.findByRole('heading', { name: 'Jane Doe' })).toBeInTheDocument();
      expect(screen.getByText('Captain · #M-100 · Station 2')).toBeInTheDocument();
      expect(await screen.findByRole('region', { name: 'Assigned to keep' })).toHaveTextContent('Helmet');
      expect(await row(/Jane Doe/)).toHaveAttribute('aria-current', 'true');
      expect(window.location.search).toBe('?user=u-1');
    });

    it('moves focus to the member when the list gives way to them, and back to their row', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await row(/Jane Doe/));
      expect(await screen.findByRole('heading', { name: 'Jane Doe' })).toHaveFocus();
      await user.click(screen.getByRole('link', { name: 'All members' }));
      expect(await row(/Jane Doe/)).toHaveFocus();
    });

    it('says how late a loan is, and when one is due', async () => {
      const day = 86_400_000;
      const loan = (id: string, at: number, late: boolean) => ({
        checkout_id: id,
        item_id: id,
        item_name: `Radio ${id}`,
        checked_out_at: '2026-01-01T00:00:00Z',
        expected_return_at: new Date(at).toISOString(),
        is_overdue: late,
      });
      api.getUserInventory.mockResolvedValue({
        ...holding('Helmet'),
        active_checkouts: [
          loan('A', Date.now() - 6.5 * day, true),
          loan('B', Date.now() - day / 24, true),
          loan('C', Date.now() + 3 * day, false),
        ],
      });
      renderPage('?user=u-1');
      const loans = within(await screen.findByRole('region', { name: 'On loan' })).getAllByRole('listitem');
      expect(loans[0]).toHaveTextContent(/6 days overdue · was due/);
      expect(loans[1]).toHaveTextContent(/Overdue · was due/);
      expect(loans[2]).toHaveTextContent(/Due /);
      expect(loans[2]).not.toHaveTextContent(/overdue/i);
    });

    it('hands out and takes back through the header, naming the one item a row is about', async () => {
      const user = userEvent.setup();
      renderPage('?user=u-1');
      const member = { userId: 'u-1', memberName: 'Jane Doe' };
      await user.click(await screen.findByRole('button', { name: 'Hand out gear to Jane Doe' }));
      expect(handOut).toHaveBeenCalledWith(member);
      await user.click(screen.getByRole('button', { name: 'Take back gear from Jane Doe' }));
      expect(takeBack).toHaveBeenLastCalledWith(member, undefined);
      await user.click(await screen.findByRole('button', { name: 'Return: Helmet' }));
      expect(takeBack).toHaveBeenLastCalledWith(member, 'as-1');
    });

    it('shows gear handed out from the header without being reopened', async () => {
      const user = userEvent.setup();
      renderPage('?user=u-1');
      await screen.findByText('Helmet');
      api.getUserInventory.mockResolvedValue(holding('Portable radio'));
      await user.click(screen.getByRole('button', { name: 'finish hand-out' }));
      expect(await screen.findByText('Portable radio')).toBeInTheDocument();
      expect(api.getMembersSummary).toHaveBeenCalledTimes(2);
    });

    it('links to the decision on what they have asked for', async () => {
      renderPage('?user=u-1', {
        requests: [
          { id: 'r-1', requester_id: 'u-1', item_name: 'Gloves', quantity: 1, requested_size: 'l' },
          { id: 'r-2', requester_id: 'u-2', item_name: 'Jacket', quantity: 1 },
        ],
      });
      const waiting = await screen.findByRole('region', { name: 'Waiting for you' });
      expect(within(waiting).getAllByRole('link')).toHaveLength(1);
      expect(within(waiting).getByRole('link', { name: 'Review: Wants Gloves, size L' })).toHaveAttribute(
        'href',
        '/inventory/admin/requests?request=r-1'
      );
    });

    it('says when what they are waiting for did not load, and tries again', async () => {
      const user = userEvent.setup();
      renderPage('?user=u-1', {}, ['returns', 'write-offs']);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('did not load (returns)');
      reloadHeader.mockClear();
      await user.click(within(alert).getByRole('button', { name: 'Retry' }));
      expect(reloadHeader).toHaveBeenCalledTimes(1);
    });

    it('shows the sizes saved, and reads them again after they are edited', async () => {
      const user = userEvent.setup();
      api.getMemberSizePreferences.mockResolvedValue({ shirt_size: 'xl', boot_size: '11', boot_width: 'W' });
      renderPage('?user=u-1');
      expect(await screen.findByText('11 W')).toBeInTheDocument();
      expect(screen.getByText('XL')).toBeInTheDocument();
      expect(screen.queryByText('Glove')).not.toBeInTheDocument();

      api.getMemberSizePreferences.mockResolvedValue({ shirt_size: 'm' });
      await user.click(screen.getByRole('button', { name: 'Edit sizes for Jane Doe' }));
      await user.click(screen.getByRole('button', { name: 'close sizes' }));
      expect(await screen.findByText('M')).toBeInTheDocument();
    });

    it('does not say a member holds nothing, or has no sizes, when that did not load', async () => {
      const user = userEvent.setup();
      api.getUserInventory.mockRejectedValueOnce(new Error('boom'));
      api.getMemberSizePreferences.mockRejectedValueOnce(new Error('boom'));
      renderPage('?user=u-1');
      expect(await screen.findByText('What Jane Doe holds did not load.')).toBeInTheDocument();
      expect(await screen.findByText(/Sizes did not load/)).toBeInTheDocument();
      expect(screen.queryByText('Jane Doe holds no gear.')).not.toBeInTheDocument();
      expect(screen.queryByText('No sizes saved yet.')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(await screen.findByText('Helmet')).toBeInTheDocument();
    });

    it('treats an answer without the lists as a failed load', async () => {
      api.getUserInventory.mockResolvedValue({});
      renderPage('?user=u-1');
      expect(await screen.findByText('What Jane Doe holds did not load.')).toBeInTheDocument();
    });

    // A slower answer for the member opened first must not list one person's
    // gear under another's name.
    it("never shows the first member's gear under the second's name", async () => {
      let releaseJane: (v: UserInventoryResponse) => void = () => undefined;
      api.getUserInventory.mockImplementation((id: string) =>
        id === 'u-1'
          ? new Promise<UserInventoryResponse>((resolve) => {
              releaseJane = resolve;
            })
          : Promise.resolve(holding('Radio'))
      );
      const user = userEvent.setup();
      renderPage();
      await user.click(await row(/Jane Doe/));
      await user.click(await row(/Bob Smith/));
      expect(await screen.findByText('Radio')).toBeInTheDocument();
      await act(async () => {
        releaseJane(holding('Helmet'));
        await Promise.resolve();
      });
      expect(screen.queryByText('Helmet')).not.toBeInTheDocument();
      expect(screen.getByText('Radio')).toBeInTheDocument();
    });
  });

  // The list is current members only, and a departure clearance is created
  // after the drop has made the member inactive.
  describe('a member who has left', () => {
    beforeEach(() => {
      api.getMembersSummary.mockImplementation((_search: unknown, id?: string) =>
        Promise.resolve({ members: id === 'u-9' ? [jane, bob, gone] : [jane, bob], total: 2 })
      );
    });

    it('is asked for by the link that names them', async () => {
      renderPage('?user=u-9');
      expect(await screen.findByRole('heading', { name: 'Sam Gone' })).toBeInTheDocument();
      expect(api.getMembersSummary).toHaveBeenCalledTimes(1);
      expect(api.getMembersSummary).toHaveBeenCalledWith(undefined, 'u-9');
    });

    it('is asked for when their card is scanned', async () => {
      const user = userEvent.setup();
      renderPage();
      await row(/Jane Doe/);
      await user.click(screen.getByRole('button', { name: 'Scan ID card' }));
      await user.click(screen.getByRole('button', { name: 'scan a card' }));
      expect(await screen.findByRole('heading', { name: 'Sam Gone' })).toBeInTheDocument();
    });

    it('is reported when the department has no record of them', async () => {
      renderPage('?user=nobody');
      expect(await screen.findByText(/That member is not in your department/)).toBeInTheDocument();
      expect(await row(/Jane Doe/)).toBeInTheDocument();
    });
  });

  describe('former members holding property', () => {
    const former = {
      user_id: 'u-9',
      member_name: 'Sam Gone',
      dropped_date: '2026-01-01T00:00:00Z',
      days_since_drop: 40,
      items_outstanding: 2,
      total_value: 10,
      reminders_sent: [],
      reminders_not_emailed: [],
    };

    it('are listed only when there are some', async () => {
      const { unmount } = renderPage();
      await row(/Jane Doe/);
      await waitFor(() => expect(mockGetOverdueReturns).toHaveBeenCalled());
      expect(screen.queryByText('Former members still holding property')).not.toBeInTheDocument();
      unmount();

      mockGetOverdueReturns.mockResolvedValue({ members: [former] });
      renderPage();
      expect(await screen.findByText('Former members still holding property')).toBeInTheDocument();
    });

    it('are not asked for at a shared station', async () => {
      station = { id: 's1', name: 'Quartermaster', areas: ['inventory'] };
      renderPage();
      await row(/Jane Doe/);
      expect(mockGetOverdueReturns).not.toHaveBeenCalled();
    });

    it('are not asked for without permission to manage members', async () => {
      mockCheckPermission.mockReturnValue(false);
      renderPage();
      await row(/Jane Doe/);
      expect(mockGetOverdueReturns).not.toHaveBeenCalled();
    });
  });
});
