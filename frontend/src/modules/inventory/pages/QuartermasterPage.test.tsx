/**
 * The Quartermaster's Desk, drawn inside the header it reads its figures from.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const api = vi.hoisted(() => ({
  getEquipmentRequests: vi.fn(),
  getReturnRequests: vi.fn(),
  getOverdueCheckouts: vi.fn(),
  getDepartureClearances: vi.fn(),
  getWriteOffRequests: vi.fn(),
  getMembersSummary: vi.fn(),
}));

vi.mock('../../../services/api', () => ({ inventoryService: api }));

const mockUser: { current: unknown } = { current: null };
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: () => boolean; user: unknown }) => unknown) =>
    selector({ checkPermission: () => true, user: mockUser.current }),
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

// The two windows a counter task opens have their own tests; here it only
// matters which one opens, and for whom.
vi.mock('../../../components/InventoryScanModal', () => ({
  InventoryScanModal: ({
    isOpen,
    memberName,
    userId,
    onComplete,
  }: {
    isOpen: boolean;
    memberName: string;
    userId: string;
    onComplete: () => void;
  }) => (isOpen ? <button onClick={onComplete}>{`handing out to ${memberName} (${userId})`}</button> : null),
}));
vi.mock('../../../components/ReturnItemsModal', () => ({
  ReturnItemsModal: ({
    isOpen,
    memberName,
    userId,
    onComplete,
  }: {
    isOpen: boolean;
    memberName: string;
    userId: string;
    onComplete: () => void;
  }) => (isOpen ? <button onClick={onComplete}>{`taking back from ${memberName} (${userId})`}</button> : null),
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
      <button onClick={() => onMemberIdentified({ userId: 'gone', memberName: 'Pat Former' })}>scan a card</button>
    ) : null,
}));

import { QuartermasterLayout } from '../components/QuartermasterLayout';
import { useCounterCompletion } from '../components/quartermasterShell';
import { QuartermasterPage } from './QuartermasterPage';

const member = (id: string, first: string, last: string, total: number) => ({
  user_id: id,
  username: `${first}.${last}`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  membership_number: `10${id}`,
  permanent_count: total,
  checkout_count: 0,
  issued_count: 0,
  overdue_count: 0,
  total_items: total,
});

const request = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  requester_name: `Asker ${id}`,
  item_name: 'Structural gloves',
  quantity: 1,
  request_type: 'issuance',
  requested_duration: 'ongoing',
  priority: 'normal',
  status: 'pending',
  created_at: '2026-01-05T12:00:00Z',
  ...over,
});

const renderDesk = () => {
  window.history.pushState({}, '', '/inventory/admin/quartermaster');
  return renderWithRouter(
    <QuartermasterLayout>
      <QuartermasterPage />
    </QuartermasterLayout>
  );
};

const panel = (name: string) => screen.findByRole('region', { name });
const figures = () => screen.getByRole('list', { name: 'Quartermaster figures' });

describe('QuartermasterPage', () => {
  beforeEach(() => {
    mockUser.current = null;
    for (const mock of Object.values(api)) mock.mockReset();
    api.getEquipmentRequests.mockResolvedValue({ requests: [], total: 0 });
    api.getReturnRequests.mockResolvedValue([]);
    api.getOverdueCheckouts.mockResolvedValue({ checkouts: [], total: 0 });
    api.getDepartureClearances.mockResolvedValue({ clearances: [], total: 0 });
    api.getWriteOffRequests.mockResolvedValue([]);
    api.getMembersSummary.mockResolvedValue({
      members: [member('1', 'Jordan', 'Ellis', 3), member('2', 'Sam', 'Whitaker', 4)],
      total: 2,
    });
  });

  it('adds up what is out and what is waiting in the header', async () => {
    api.getEquipmentRequests.mockResolvedValue({ requests: [request('a')], total: 12 });
    api.getOverdueCheckouts.mockResolvedValue({ checkouts: [], total: 2 });
    api.getReturnRequests.mockResolvedValue([
      { id: 'r', item_name: 'Coat', quantity_returning: 1, created_at: '2026-01-05T12:00:00Z' },
    ]);
    renderDesk();

    expect(screen.getByRole('heading', { level: 1, name: 'Quartermaster' })).toBeInTheDocument();
    await waitFor(() => expect(figures()).toHaveTextContent('Out to current members 7'));
    expect(figures()).toHaveTextContent('Overdue 2');
    expect(figures()).toHaveTextContent('Waiting for you 15');
    expect(screen.getByRole('tab', { name: 'Requests & Returns' })).toHaveAccessibleDescription(/13 need attention/);
    expect(screen.getByRole('tab', { name: 'Loans' })).toHaveAccessibleDescription(/2 need attention/);
  });

  it('lists only the pages a shared station opens', () => {
    mockUser.current = { station: { id: 's-1', name: 'Supply room', areas: ['inventory'] } };
    renderDesk();

    expect(screen.getByRole('tab', { name: 'Kits & Limits' })).toBeInTheDocument();
    // Write-offs and charges are both decided away from the station.
    expect(screen.queryByRole('tab', { name: 'Losses & Charges' })).not.toBeInTheDocument();
  });

  it('files itself under Administration, not under the hub its address still sits in', () => {
    renderDesk();
    const trail = screen.getByRole('navigation', { name: /breadcrumb/i });
    expect(within(trail).getByText('Administration')).toBeInTheDocument();
    expect(within(trail).queryByText(/Inventory/)).not.toBeInTheDocument();
  });

  it('shows the high-priority request first, then the longest wait, and counts the ones it leaves out', async () => {
    api.getEquipmentRequests.mockResolvedValue({
      requests: [
        request('new', { created_at: '2026-03-01T12:00:00Z' }),
        request('old', { created_at: '2026-01-01T12:00:00Z', quantity: 2, requested_size: 'l' }),
        request('urgent', { created_at: '2026-04-01T12:00:00Z', priority: 'high', requested_duration: 'temporary' }),
        ...['x', 'y', 'z'].map((id) => request(id, { created_at: '2026-02-01T12:00:00Z' })),
      ],
      total: 40,
    });
    renderDesk();

    const asking = await panel('Asking for gear');
    const rows = within(asking).getAllByRole('listitem');
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent('Asker urgent');
    expect(rows[0]).toHaveTextContent('Wants to borrow Structural gloves');
    expect(rows[0]).toHaveTextContent('High priority');
    expect(rows[1]).toHaveTextContent('Asker old');
    expect(rows[1]).toHaveTextContent('Wants 2 × Structural gloves, size L');
    expect(within(asking).getByText('40')).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      '/inventory/admin/requests?request=urgent'
    );
  });

  it('finds the longest wait on the last page of requests, which come newest first', async () => {
    const all = Array.from({ length: 205 }, (_, index) => request(`${index}`));
    all[204] = request('oldest', { created_at: '2025-11-01T12:00:00Z' });
    api.getEquipmentRequests.mockImplementation(({ skip, limit }: { skip: number; limit: number }) =>
      Promise.resolve({ requests: all.slice(skip, skip + limit), total: all.length })
    );
    renderDesk();
    const rows = within(await panel('Asking for gear')).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Asker oldest');
  });

  it('lists overdue loans ahead of return notices, and words only the loan as overdue', async () => {
    api.getOverdueCheckouts.mockResolvedValue({
      checkouts: [
        {
          checkout_id: 'loan-1',
          user_name: 'Morgan Diaz',
          item_name: 'Thermal imaging camera',
          checked_out_at: '2026-01-01T12:00:00Z',
          expected_return_at: '2026-01-10T12:00:00Z',
          is_overdue: true,
        },
      ],
      total: 1,
    });
    api.getReturnRequests.mockResolvedValue([
      {
        id: 'ret-1',
        requester_name: 'Drew Patel',
        item_name: 'Duty shirt',
        quantity_returning: 2,
        created_at: '2026-01-05T12:00:00Z',
      },
    ]);
    renderDesk();

    const rows = within(await panel('Coming back')).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(/Morgan Diaz.*overdue · due Jan 10, 2026/);
    expect(within(rows[0] as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      '/inventory/checkouts?checkout=loan-1'
    );
    expect(rows[1]).toHaveTextContent('Bringing back 2 × Duty shirt');
    expect(rows[1]).toHaveTextContent('1/5/2026');
    expect(rows[1]).not.toHaveTextContent('overdue');
  });

  // A clearance opens as `initiated`, so asking for `in_progress` alone hid a
  // member who had just left (workflow review W15).
  it('lists clearances in both open statuses', async () => {
    api.getDepartureClearances.mockImplementation(({ status }: { status: string }) =>
      Promise.resolve({
        clearances: [
          { id: status, member_name: `Leaver ${status}`, status, items_outstanding: 1, initiated_at: '2026-01-05' },
        ],
        total: 1,
      })
    );
    renderDesk();

    const leaving = await panel('Leaving the department');
    expect(within(leaving).getByText('Leaver initiated')).toBeInTheDocument();
    expect(within(leaving).getByText('Leaver in_progress')).toBeInTheDocument();
    expect(within(leaving).getAllByText('1 item still to return')).toHaveLength(2);
  });

  it('leaves out the clearance and write-off lists when there is nothing in them', async () => {
    renderDesk();
    expect(await screen.findByText('Nobody is waiting for gear.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Leaving the department' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Losses to decide' })).not.toBeInTheDocument();
  });

  it('finds a member by number and opens the right window for them', async () => {
    const user = userEvent.setup();
    renderDesk();
    await screen.findByText('Nobody is waiting for gear.');

    await user.type(screen.getByRole('searchbox', { name: /Find a member/ }), '102');
    const matches = screen.getByRole('list', { name: 'Matching members' });
    expect(within(matches).getAllByRole('listitem')).toHaveLength(1);
    expect(within(matches).getByText('#102 · 4 permanent')).toBeInTheDocument();
    expect(within(matches).getByRole('link', { name: 'Sam Whitaker' })).toHaveAttribute(
      'href',
      '/inventory/admin/members?user=2'
    );

    await user.click(within(matches).getByRole('button', { name: 'Hand out gear to Sam Whitaker, #102' }));
    expect(screen.getByText('handing out to Sam Whitaker (2)')).toBeInTheDocument();
  });

  // Gear handed to the wrong account of two is a wrong record nobody notices.
  it('tells two members of the same name apart, by number or else by username', async () => {
    const user = userEvent.setup();
    api.getMembersSummary.mockResolvedValue({
      members: [
        member('1', 'Alex', 'Smith', 0),
        { ...member('2', 'Alex', 'Smith', 0), membership_number: undefined, username: 'asmith2' },
      ],
      total: 2,
    });
    renderDesk();
    await screen.findByText('Nobody is waiting for gear.');
    await user.type(screen.getByRole('searchbox', { name: /Find a member/ }), 'alex');

    const rows = within(screen.getByRole('list', { name: 'Matching members' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('#101');
    expect(rows[1]).toHaveTextContent('asmith2');
    await user.click(screen.getByRole('button', { name: 'Hand out gear to Alex Smith, asmith2' }));
    expect(screen.getByText('handing out to Alex Smith (2)')).toBeInTheDocument();
  });

  it('counts again once gear is taken back', async () => {
    const user = userEvent.setup();
    renderDesk();
    await screen.findByText('Nobody is waiting for gear.');
    await user.type(screen.getByRole('searchbox', { name: /Find a member/ }), 'jordan');
    await user.click(screen.getByRole('button', { name: 'Take back gear from Jordan Ellis, #101' }));

    api.getMembersSummary.mockResolvedValue({ members: [member('1', 'Jordan', 'Ellis', 1)], total: 1 });
    await user.click(screen.getByRole('button', { name: 'taking back from Jordan Ellis (1)' }));
    await waitFor(() => expect(figures()).toHaveTextContent('Out to current members 1'));
  });

  it('tells the page inside it once gear is handed out', async () => {
    const reloadList = vi.fn();
    const PageWithItsOwnList = () => {
      useCounterCompletion(reloadList);
      return null;
    };
    const user = userEvent.setup();
    window.history.pushState({}, '', '/inventory/admin/quartermaster');
    renderWithRouter(
      <QuartermasterLayout>
        <PageWithItsOwnList />
        <QuartermasterPage />
      </QuartermasterLayout>
    );
    await screen.findByText('Nobody is waiting for gear.');
    await user.type(screen.getByRole('searchbox', { name: /Find a member/ }), 'jordan');
    await user.click(screen.getByRole('button', { name: 'Hand out gear to Jordan Ellis, #101' }));
    expect(reloadList).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'handing out to Jordan Ellis (1)' }));
    expect(reloadList).toHaveBeenCalledTimes(1);
  });

  it('serves a member whose card scans but who is not on the active list', async () => {
    const user = userEvent.setup();
    renderDesk();
    await screen.findByText('Nobody is waiting for gear.');
    await user.click(screen.getByRole('button', { name: 'Scan ID card' }));
    await user.click(screen.getByRole('button', { name: 'scan a card' }));

    await user.click(screen.getByRole('button', { name: 'Take back gear from Pat Former' }));
    expect(screen.getByRole('button', { name: 'taking back from Pat Former (gone)' })).toBeInTheDocument();
  });

  it('says a list did not load instead of reporting that nothing is waiting', async () => {
    api.getEquipmentRequests.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderDesk();

    expect(await screen.findByRole('alert')).toHaveTextContent('gear requests');
    const asking = await panel('Asking for gear');
    expect(within(asking).getByText('This list did not load.')).toBeInTheDocument();
    expect(within(asking).queryByText('0')).not.toBeInTheDocument();
    expect(figures()).toHaveTextContent('Waiting for you –');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Nobody is waiting for gear.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // A captive portal answers 200 with a page of HTML.
  it('treats a malformed body as a list that did not load', async () => {
    api.getDepartureClearances.mockResolvedValue({});
    api.getOverdueCheckouts.mockResolvedValue({ checkouts: 'nope' });
    renderDesk();

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('departure clearances');
    expect(banner).toHaveTextContent('temporary loans');
    expect(figures()).toHaveTextContent('Overdue –');
  });
});
