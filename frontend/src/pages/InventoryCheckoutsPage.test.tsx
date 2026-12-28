import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockGetActive = vi.fn();
const mockGetOverdue = vi.fn();
const mockExtend = vi.fn();
const mockCheckIn = vi.fn();

vi.mock('../services/api', () => ({
  // Read by the Operations section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  inventoryService: {
    getActiveTemporaryLoans: (...a: unknown[]) => mockGetActive(...a) as unknown,
    getOverdueTemporaryLoans: (...a: unknown[]) => mockGetOverdue(...a) as unknown,
    extendTemporaryLoan: (...a: unknown[]) => mockExtend(...a) as unknown,
    checkInTemporaryLoan: (...a: unknown[]) => mockCheckIn(...a) as unknown,
  },
}));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import InventoryCheckoutsPage from './InventoryCheckoutsPage';
import { InsideQuartermaster } from '../modules/inventory/test/InsideQuartermaster';

function firstOf(elements: HTMLElement[]): HTMLElement {
  const [head] = elements;
  if (!head) throw new Error('expected at least one matching element');
  return head;
}

const loan = {
  checkout_id: 'co-1',
  item_id: 'coat-1',
  item_name: 'Structural Coat',
  user_name: 'Alex Brooks',
  checked_out_at: '2026-09-29T20:00:00Z',
  expected_return_at: '2026-10-01T02:00:00Z',
  is_overdue: false,
};

describe('InventoryCheckoutsPage', () => {
  beforeEach(() => {
    mockGetActive.mockReset();
    mockGetActive.mockResolvedValue({ checkouts: [loan], total: 1 });
    mockGetOverdue.mockReset();
    mockGetOverdue.mockResolvedValue({ checkouts: [], total: 0 });
    mockExtend.mockReset();
    mockExtend.mockResolvedValue({});
  });

  it("shows loan dates in the department's zone on desktop and mobile", async () => {
    renderWithRouter(<InventoryCheckoutsPage />);

    expect(await screen.findAllByText('Sep 29, 2026')).toHaveLength(2);
    expect(screen.getAllByText('Sep 30, 2026')).toHaveLength(2);
  });

  it('lists a loan made from the Quartermaster header without a manual refresh', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <InsideQuartermaster>
        <InventoryCheckoutsPage />
      </InsideQuartermaster>
    );
    await screen.findAllByText('Structural Coat');

    mockGetActive.mockResolvedValue({
      checkouts: [loan, { ...loan, checkout_id: 'co-2', item_name: 'Thermal Camera' }],
      total: 2,
    });
    await user.click(screen.getByRole('button', { name: 'finish hand-out' }));
    expect(await screen.findAllByText('Thermal Camera')).not.toHaveLength(0);
  });

  it('has the Quartermaster header count again once a loan is checked in or extended', async () => {
    mockCheckIn.mockResolvedValue({});
    const reload = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderWithRouter(
      <InsideQuartermaster reload={reload}>
        <InventoryCheckoutsPage />
      </InsideQuartermaster>
    );

    await user.click(firstOf(await screen.findAllByRole('button', { name: /Check In/i })));
    const checkIn = await screen.findByRole('dialog', { name: /Check In/i });
    await user.click(within(checkIn).getByRole('button', { name: 'Check In' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    await user.click(firstOf(await screen.findAllByRole('button', { name: /Extend/ })));
    const extend = await screen.findByRole('dialog', { name: 'Extend Return Date' });
    await user.type(within(extend).getByLabelText(/New return date/), '2026-10-05');
    await user.click(within(extend).getByRole('button', { name: 'Extend' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });

  // new Date('2026-10-05') is UTC midnight, the evening of Oct 4 in Central:
  // a loan extended to Oct 5 was listed as due Oct 4.
  it("extends a loan to the end of the chosen day in the department's zone", async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryCheckoutsPage />);
    // The phone cards and the desktop table are both in the DOM.
    await user.click(firstOf(await screen.findAllByRole('button', { name: /Extend/ })));
    const dialog = await screen.findByRole('dialog', { name: 'Extend Return Date' });
    await user.type(within(dialog).getByLabelText(/New return date/), '2026-10-05');
    await user.click(within(dialog).getByRole('button', { name: 'Extend' }));

    await waitFor(() => expect(mockExtend).toHaveBeenCalledTimes(1));
    expect(mockExtend).toHaveBeenCalledWith('co-1', '2026-10-06T04:59:00.000Z');
  });
});

describe("InventoryCheckoutsPage — the dashboard tile's ?status=overdue", () => {
  const overdueLoan = {
    ...loan,
    checkout_id: 'co-2',
    item_name: 'SCBA Mask',
    user_name: 'Jo Rivera',
    expected_return_at: '2026-09-01T22:00:00Z',
    is_overdue: true,
  };

  beforeEach(() => {
    mockGetActive.mockReset();
    mockGetActive.mockResolvedValue({ checkouts: [loan, overdueLoan], total: 2 });
    mockGetOverdue.mockReset();
    mockGetOverdue.mockResolvedValue({ checkouts: [overdueLoan], total: 1 });
  });

  // renderWithRouter mounts a BrowserRouter, which reads window.location, so
  // the URL is the fixture and has to be put back for the tests after this.
  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  const renderAt = (url: string) => {
    window.history.pushState({}, '', url);
    return renderWithRouter(<InventoryCheckoutsPage />);
  };

  it('opens on the Overdue tab, listing only the overdue loans', async () => {
    renderAt('/inventory/checkouts?status=overdue');

    expect(await screen.findByRole('tab', { name: /Overdue/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Active Temporary Loans/ })).toHaveAttribute('aria-selected', 'false');
    const table = screen.getByRole('table');
    expect(within(table).getByText('SCBA Mask')).toBeInTheDocument();
    expect(within(table).queryByText('Structural Coat')).not.toBeInTheDocument();
  });

  it('opens on the Active tab without the parameter, as before', async () => {
    renderAt('/inventory/checkouts');

    expect(await screen.findByRole('tab', { name: /Active Temporary Loans/ })).toHaveAttribute('aria-selected', 'true');
    expect(within(screen.getByRole('table')).getByText('Structural Coat')).toBeInTheDocument();
  });

  it('clears the filter from the URL when the Active tab is chosen', async () => {
    const user = userEvent.setup();
    renderAt('/inventory/checkouts?status=overdue');

    await user.click(await screen.findByRole('tab', { name: /Active Temporary Loans/ }));

    await waitFor(() => expect(window.location.search).toBe(''));
    expect(within(screen.getByRole('table')).getByText('Structural Coat')).toBeInTheDocument();
  });

  it('says the loans failed to load rather than that there are none', async () => {
    mockGetActive.mockRejectedValue(new Error('Server is down'));
    renderWithRouter(<InventoryCheckoutsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Server is down');
    expect(screen.queryByText('There are no active temporary loans.')).not.toBeInTheDocument();
  });

  it('says a search matched nothing rather than that there are no loans', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryCheckoutsPage />);
    await user.type(await screen.findByRole('textbox', { name: /Search by item/ }), 'zzz');

    expect(await screen.findByText('No temporary loans match this search.')).toBeInTheDocument();
    expect(screen.queryByText('There are no active temporary loans.')).not.toBeInTheDocument();
  });

  it('asks before Escape drops typed damage notes', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryCheckoutsPage />);
    await user.click(firstOf(await screen.findAllByRole('button', { name: /Check In/ })));
    await user.type(await screen.findByRole('textbox', { name: /Damage Notes/ }), 'Torn cuff');
    await user.keyboard('{Escape}');

    expect(await screen.findByText('Discard your changes?')).toBeInTheDocument();
  });
});

describe('InventoryCheckoutsPage — what the lists leave out', () => {
  beforeEach(() => {
    mockGetActive.mockReset();
    mockGetActive.mockResolvedValue({ checkouts: [loan], total: 1 });
    mockGetOverdue.mockReset();
    mockGetOverdue.mockResolvedValue({ checkouts: [], total: 0 });
  });

  it('counts every loan on the tab and says when the list is cut short', async () => {
    mockGetActive.mockResolvedValue({ checkouts: [loan], total: 240 });
    renderWithRouter(<InventoryCheckoutsPage />);

    expect(await screen.findByRole('tab', { name: /Active Temporary Loans\s*240/ })).toBeInTheDocument();
    expect(screen.getByText(/Showing 1 of 240 loans/)).toBeInTheDocument();
  });

  it('says nothing about a cut when every loan is listed', async () => {
    renderWithRouter(<InventoryCheckoutsPage />);

    expect(await screen.findByRole('tab', { name: /Active Temporary Loans\s*1$/ })).toBeInTheDocument();
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument();
  });
});
