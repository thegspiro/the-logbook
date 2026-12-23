import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { UserInventoryResponse } from '../types';

const mockGetUserInventory = vi.fn();
const mockGetEquipmentRequests = vi.fn();
const mockGetReturnRequests = vi.fn();
const mockGetItems = vi.fn();
const mockGetRequestableCatalog = vi.fn();
const mockCreateEquipmentRequest = vi.fn();
const mockCheckInItem = vi.fn();
const mockExtendCheckout = vi.fn();
const mockCreateReturnRequest = vi.fn();

vi.mock('../../../services/api', () => ({
  // Read by the Operations section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  inventoryService: {
    getUserInventory: (...a: unknown[]) => mockGetUserInventory(...a) as unknown,
    getEquipmentRequests: (...a: unknown[]) => mockGetEquipmentRequests(...a) as unknown,
    getReturnRequests: (...a: unknown[]) => mockGetReturnRequests(...a) as unknown,
    getItems: (...a: unknown[]) => mockGetItems(...a) as unknown,
    getRequestableCatalog: (...a: unknown[]) => mockGetRequestableCatalog(...a) as unknown,
    createEquipmentRequest: (...a: unknown[]) => mockCreateEquipmentRequest(...a) as unknown,
    checkInItem: (...a: unknown[]) => mockCheckInItem(...a) as unknown,
    extendCheckout: (...a: unknown[]) => mockExtendCheckout(...a) as unknown,
    createReturnRequest: (...a: unknown[]) => mockCreateReturnRequest(...a) as unknown,
    getMySizePreferences: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector?: (s: { user: unknown }) => unknown) => {
    const state = { user: { id: 'me', rank: 'ff', positions: [] } };
    return selector ? selector(state) : state;
  },
}));

vi.mock('../../../hooks/useRanks', () => ({ useRanks: () => ({ ranks: [] }) }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]): void => {
      mockToastSuccess(...a);
    },
    error: (...a: unknown[]): void => {
      mockToastError(...a);
    },
  },
}));

import MyEquipmentPage from './MyEquipmentPage';

const emptyInv: UserInventoryResponse = {
  permanent_assignments: [],
  active_checkouts: [],
  issued_items: [],
};

const fullInv: UserInventoryResponse = {
  permanent_assignments: [
    {
      assignment_id: 'as-1',
      item_id: 'it-1',
      item_name: 'Turnout Coat',
      condition: 'good',
      assigned_date: '2026-01-01T00:00:00Z',
    },
  ],
  active_checkouts: [
    {
      checkout_id: 'co-1',
      item_id: 'it-2',
      item_name: 'Thermal Camera',
      checked_out_at: '2026-02-01T00:00:00Z',
      expected_return_at: '2026-02-03T00:00:00Z',
      is_overdue: false,
    },
  ],
  issued_items: [
    {
      issuance_id: 'is-1',
      item_id: 'it-3',
      item_name: 'Work Gloves',
      quantity_issued: 1,
      issued_at: '2026-02-05T00:00:00Z',
    },
  ],
};

describe('MyEquipmentPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUserInventory.mockResolvedValue(emptyInv);
    mockGetEquipmentRequests.mockResolvedValue({ requests: [] });
    mockGetReturnRequests.mockResolvedValue([]);
    mockGetItems.mockResolvedValue({ items: [], total: 0 });
    mockGetRequestableCatalog.mockResolvedValue({ products: [], categories: [] });
    mockCreateEquipmentRequest.mockResolvedValue({});
    mockCheckInItem.mockResolvedValue({});
    mockExtendCheckout.mockResolvedValue({});
    mockCreateReturnRequest.mockResolvedValue({});
  });

  it('renders the header after loading', async () => {
    renderWithRouter(<MyEquipmentPage />);
    expect(await screen.findByRole('heading', { name: 'My Issued Gear' })).toBeInTheDocument();
    expect(mockGetUserInventory).toHaveBeenCalledWith('me');
  });

  it('shows empty section messaging when nothing is assigned', async () => {
    renderWithRouter(<MyEquipmentPage />);
    expect(await screen.findByText('Nothing has been issued to you yet.')).toBeInTheDocument();
    expect(screen.getByText(/When the quartermaster hands you department gear/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /walkthrough in the Learning Center/ })).toHaveAttribute(
      'href',
      '/learning/gear'
    );
    expect(screen.getByText('Issued to Me')).toBeInTheDocument();
    expect(screen.getByText(/A temporary loan is gear lent to you for a set time/)).toBeInTheDocument();
    expect(screen.getByText('Active Temporary Loans')).toBeInTheDocument();
    // Permanent assignments and pool issuances share one section; a member
    // holds both open-endedly, so nothing on this page splits them any more.
    expect(screen.queryByText('Permanent Assignments')).not.toBeInTheDocument();
    expect(screen.queryByText('Issued Items')).not.toBeInTheDocument();
  });

  // Was a toast alone, behind an empty-looking page; the failure is now said
  // where the gear would be (see the load-failure block below).
  it('gives no item count in the header when the gear failed to load', async () => {
    // A count of 0 beside the error says the member holds nothing, which is
    // the claim the error notice exists to avoid making.
    mockGetUserInventory.mockRejectedValue(new Error('boom'));
    renderWithRouter(<MyEquipmentPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
    expect(screen.queryByText(/\(0 items\)/)).not.toBeInTheDocument();
  });

  it('reports a failed inventory load on the page', async () => {
    mockGetUserInventory.mockRejectedValue(new Error('boom'));
    renderWithRouter(<MyEquipmentPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
  });

  it('renders assigned, checked-out, and issued items', async () => {
    mockGetUserInventory.mockResolvedValue(fullInv);
    renderWithRouter(<MyEquipmentPage />);
    expect(await screen.findByText('Turnout Coat')).toBeInTheDocument();
    expect(screen.getByText('Thermal Camera')).toBeInTheDocument();
    expect(screen.getByText('Work Gloves')).toBeInTheDocument();
    expect(screen.getByText('Loaned: Feb 1, 2026')).toBeInTheDocument();
    expect(screen.getByText('Due: Feb 3, 2026')).toBeInTheDocument();
  });

  it('does not let a member mark an active checkout physically received', async () => {
    mockGetUserInventory.mockResolvedValue(fullInv);
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Thermal Camera');
    expect(screen.queryByRole('button', { name: 'Check In' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Notify quartermaster of return/ })).not.toHaveLength(0);
    expect(mockCheckInItem).not.toHaveBeenCalled();
  });

  it('lists assignments and issuances in one section, most recent first', async () => {
    mockGetUserInventory.mockResolvedValue(fullInv);
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Turnout Coat');

    const gearNames = screen
      .getAllByRole('link')
      .filter((a) => a.getAttribute('href')?.startsWith('/inventory/items/'))
      .map((a) => a.textContent);
    // Work Gloves (issued 2026-02-05) precedes Turnout Coat (assigned
    // 2026-01-01): the two record types interleave by date rather than
    // sitting in separate blocks. The checkout trails both, in its own
    // section, so its position here is incidental.
    expect(gearNames).toEqual(['Work Gloves', 'Turnout Coat', 'Thermal Camera']);
  });

  it('tells the member what happens after they notify a return', async () => {
    mockGetUserInventory.mockResolvedValue(fullInv);
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Turnout Coat');

    await user.click(screen.getByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' }));

    expect(
      await screen.findByText(/Hand the item in as usual; it stays on your list until they confirm they have it/)
    ).toBeInTheDocument();
  });

  it('counts a single item in the singular', async () => {
    mockGetUserInventory.mockResolvedValue({
      ...fullInv,
      issued_items: [],
      active_checkouts: [],
      permanent_assignments: fullInv.permanent_assignments.slice(0, 1),
    });
    renderWithRouter(<MyEquipmentPage />);

    expect(await screen.findByText('(1 item)')).toBeInTheDocument();
  });

  it('submits a return request for an assignment row', async () => {
    mockGetUserInventory.mockResolvedValue(fullInv);
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Turnout Coat');

    // Target the row by name rather than by position: merging the two lists
    // means an assignment is no longer reliably the first action on the page.
    // Notifying does not claim the member has already handed the gear in.
    await user.click(screen.getByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(mockCreateReturnRequest).toHaveBeenCalledTimes(1));
    expect(mockCreateReturnRequest.mock.calls[0]?.[0]).toMatchObject({
      return_type: 'assignment',
      item_id: 'it-1',
      assignment_id: 'as-1',
    });
  });

  it('submits a return request for an issuance row in the same section', async () => {
    mockGetUserInventory.mockResolvedValue(fullInv);
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Work Gloves');

    await user.click(screen.getByRole('button', { name: 'Notify quartermaster of return: Work Gloves' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(mockCreateReturnRequest).toHaveBeenCalledTimes(1));
    // The merged list must not flatten the two record types onto one endpoint
    // shape: an issuance returns units against issuance_id, not assignment_id.
    expect(mockCreateReturnRequest.mock.calls[0]?.[0]).toMatchObject({
      return_type: 'issuance',
      item_id: 'it-3',
      issuance_id: 'is-1',
      quantity_returning: 1,
    });
  });

  // The tile counted pending gear requests only, and only once My Requests
  // had been opened: a member who had just notified the quartermaster of a
  // return read "0 Pending" on arrival and after a reload.
  it('counts open gear requests and return notices as pending on arrival', async () => {
    mockGetUserInventory.mockResolvedValue(fullInv);
    mockGetEquipmentRequests.mockResolvedValue({
      requests: [
        { id: 'eq-1', item_name: 'Helmet', status: 'pending', created_at: '2026-02-01T00:00:00Z' },
        { id: 'eq-2', item_name: 'Hood', status: 'fulfilled', created_at: '2026-02-01T00:00:00Z' },
      ],
    });
    mockGetReturnRequests.mockResolvedValue([
      {
        id: 'rr-1',
        item_name: 'Turnout Coat',
        return_type: 'assignment',
        status: 'requested',
        created_at: '2026-02-02T00:00:00Z',
      },
      {
        id: 'rr-2',
        item_name: 'Old Boots',
        return_type: 'assignment',
        status: 'completed',
        created_at: '2026-01-02T00:00:00Z',
      },
    ]);
    renderWithRouter(<MyEquipmentPage />);

    const tile = await screen.findByRole('group', { name: 'Pending requests' });
    await waitFor(() => expect(tile).toHaveTextContent(/^2Pending requests$/));
  });

  it('labels checkout return notices with the pending badge', async () => {
    mockGetReturnRequests.mockResolvedValue([
      {
        id: 'rr-1',
        item_name: 'Thermal Camera',
        return_type: 'checkout',
        status: 'requested',
        created_at: '2026-02-02T00:00:00Z',
      },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);

    await user.click(await screen.findByRole('button', { name: /My Requests/ }));
    expect(await screen.findByText(/^Checkout ·/)).toBeInTheDocument();
    expect(screen.getByText('Requested')).toHaveClass('bg-yellow-500/10');
  });

  it('names the fields of the return notice', async () => {
    mockGetUserInventory.mockResolvedValue({
      ...fullInv,
      issued_items: [
        {
          issuance_id: 'is-1',
          item_id: 'it-3',
          item_name: 'Work Gloves',
          quantity_issued: 3,
          issued_at: '2026-02-05T00:00:00Z',
        },
      ],
    });
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Work Gloves');

    await user.click(screen.getByRole('button', { name: 'Notify quartermaster of return: Work Gloves' }));

    const dialog = await screen.findByRole('dialog', { name: 'Notify quartermaster of return' });
    expect(within(dialog).getByRole('combobox', { name: 'Condition' })).toHaveValue('good');
    expect(within(dialog).getByRole('spinbutton', { name: 'Quantity Returning' })).toHaveValue(1);
    expect(within(dialog).getByRole('textbox', { name: 'Notes (optional)' })).toBeInTheDocument();
  });

  it('refreshes the pending count after a return notice without opening the panel', async () => {
    mockGetUserInventory.mockResolvedValue(fullInv);
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Turnout Coat');
    mockGetReturnRequests.mockResolvedValue([
      {
        id: 'rr-1',
        item_name: 'Turnout Coat',
        return_type: 'assignment',
        status: 'requested',
        created_at: '2026-02-02T00:00:00Z',
      },
    ]);

    await user.click(screen.getByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    const tile = screen.getByRole('group', { name: 'Pending requests' });
    await waitFor(() => expect(tile).toHaveTextContent(/^1Pending requests$/));
  });

  // The picked date was sent as UTC midnight, which west of Greenwich is the
  // day before; it now means the end of that day in the department's zone.
  it('extends a temporary loan to the end of the chosen day', async () => {
    mockGetUserInventory.mockResolvedValue(fullInv);
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Thermal Camera');

    await user.click(screen.getByRole('button', { name: /Extend/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Extend Temporary Loan' });
    await user.type(within(dialog).getByLabelText('New Return Date'), '2026-10-05');
    await user.click(within(dialog).getByRole('button', { name: 'Extend' }));

    await waitFor(() => expect(mockExtendCheckout).toHaveBeenCalledWith('co-1', '2026-10-05T23:59:00.000Z'));
  });

  it('loads my requests when the panel is opened', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByRole('heading', { name: 'My Issued Gear' });

    await user.click(screen.getByRole('button', { name: /My Requests/ }));
    await waitFor(() => {
      expect(mockGetEquipmentRequests).toHaveBeenCalledWith({ mine_only: true });
      expect(mockGetReturnRequests).toHaveBeenCalledWith({ mine_only: true });
    });
    expect(await screen.findByText(/You haven.t requested any equipment or returns yet/)).toBeInTheDocument();
  });

  // The request form itself moved to RequestEquipmentModal, which owns the
  // catalog browse, the size step and the payload — and is tested there. What
  // stays this page's responsibility is the wiring: the button opens it, and a
  // submitted request refreshes the panel that lists them.
  it('opens the request modal from the page action', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByRole('heading', { name: 'My Issued Gear' });

    await user.click(screen.getByRole('button', { name: /Request Equipment/ }));

    expect(await screen.findByRole('dialog', { name: 'Request Equipment' })).toBeInTheDocument();
    expect(screen.getByLabelText('What do you need?')).toBeInTheDocument();
  });

  it('shows the size a member asked for in their own request list', async () => {
    mockGetEquipmentRequests.mockResolvedValue({
      requests: [
        {
          id: 'req-1',
          requester_id: 'me',
          item_name: 'Long Sleeve',
          quantity: 1,
          request_type: 'issuance',
          requested_duration: 'ongoing',
          requested_size: 'xxxl',
          priority: 'normal',
          status: 'pending',
          created_at: '2026-03-01T00:00:00Z',
          updated_at: '2026-03-01T00:00:00Z',
        },
      ],
    });
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByRole('heading', { name: 'My Issued Gear' });

    await user.click(screen.getByRole('button', { name: /My Requests/ }));

    // Stored lowercase, shown the way the rest of the app writes it.
    expect(await screen.findByText(/Size 3XL/)).toBeInTheDocument();
    // The workflow value is not shown raw to the member.
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.queryByText('pending')).not.toBeInTheDocument();
  });

  it("shows the quartermaster's note on a decided request", async () => {
    mockGetEquipmentRequests.mockResolvedValue({
      requests: [
        {
          id: 'req-2',
          requester_id: 'me',
          item_name: 'Short Sleeve',
          quantity: 1,
          request_type: 'issuance',
          requested_duration: 'ongoing',
          requested_size: 'xs',
          priority: 'normal',
          status: 'denied',
          review_notes: 'We do not carry XS; ordered one for next month.',
          created_at: '2026-03-01T00:00:00Z',
          updated_at: '2026-03-02T00:00:00Z',
        },
      ],
    });
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByRole('heading', { name: 'My Issued Gear' });

    await user.click(screen.getByRole('button', { name: /My Requests/ }));

    expect(await screen.findByText('Declined')).toBeInTheDocument();
    expect(screen.getByText('Quartermaster: We do not carry XS; ordered one for next month.')).toBeInTheDocument();
  });
});

// W39-9: the row kept offering "Notify quartermaster of return" after a notice
// was sent, and a second press only reached the server's refusal.
describe('MyEquipmentPage — a return notice already sent', () => {
  const openNotice = (overrides: Record<string, unknown>): Record<string, unknown> => ({
    id: 'rr-1',
    organization_id: 'org-1',
    requester_id: 'me',
    return_type: 'assignment',
    item_id: 'it-1',
    item_name: 'Turnout Coat',
    assignment_id: 'as-1',
    quantity_returning: 1,
    reported_condition: 'good',
    status: 'requested',
    created_at: '2026-03-04T15:00:00Z',
    updated_at: '2026-03-04T15:00:00Z',
    ...overrides,
  });

  beforeEach(() => {
    mockGetUserInventory.mockReset();
    mockGetUserInventory.mockResolvedValue(fullInv);
    mockGetEquipmentRequests.mockReset();
    mockGetEquipmentRequests.mockResolvedValue({ requests: [] });
    mockGetReturnRequests.mockReset();
    mockGetReturnRequests.mockResolvedValue([]);
    mockCreateReturnRequest.mockReset();
    mockCreateReturnRequest.mockResolvedValue({});
    mockToastError.mockReset();
  });

  it('says the quartermaster was notified instead of offering the button again', async () => {
    mockGetReturnRequests.mockResolvedValue([
      openNotice({}),
      openNotice({
        id: 'rr-2',
        return_type: 'checkout',
        item_id: 'it-2',
        item_name: 'Thermal Camera',
        checkout_id: 'co-1',
      }),
    ]);
    renderWithRouter(<MyEquipmentPage />);

    expect(await screen.findAllByText(/Quartermaster notified/)).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' })
    ).not.toBeInTheDocument();
    // The loan row's button is unnamed beyond its text; only Work Gloves keeps one.
    expect(screen.getAllByRole('button', { name: /Notify quartermaster of return/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Notify quartermaster of return: Work Gloves' })).toBeInTheDocument();
    expect(screen.getAllByText(/Quartermaster notified/)[0]).toHaveTextContent(/Quartermaster notified \S.*2026/);
  });

  it('marks only the holding the notice is about', async () => {
    // The same item, held from another issue: that one can still be notified.
    mockGetReturnRequests.mockResolvedValue([openNotice({ assignment_id: 'an-older-assignment' })]);
    renderWithRouter(<MyEquipmentPage />);

    expect(
      await screen.findByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Quartermaster notified/)).not.toBeInTheDocument();
  });

  it('still shows the note when the gear-request list fails to load', async () => {
    mockGetEquipmentRequests.mockRejectedValue(new Error('boom'));
    mockGetReturnRequests.mockResolvedValue([openNotice({})]);
    renderWithRouter(<MyEquipmentPage />);

    expect(await screen.findByText(/Quartermaster notified/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' })
    ).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /My Requests/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
    expect(screen.queryByText(/requested any equipment/)).not.toBeInTheDocument();
  });

  it('offers the button again once the notice is no longer open', async () => {
    mockGetReturnRequests.mockResolvedValue([openNotice({ status: 'denied' })]);
    renderWithRouter(<MyEquipmentPage />);

    expect(
      await screen.findByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Quartermaster notified/)).not.toBeInTheDocument();
  });

  it('turns the row into the note after the member notifies', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);

    await user.click(await screen.findByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' }));
    mockGetReturnRequests.mockResolvedValue([openNotice({})]);
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    expect(await screen.findByText(/Quartermaster notified/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' })
    ).not.toBeInTheDocument();
  });
});

describe('MyEquipmentPage — a failed load and the return notice dialog', () => {
  beforeEach(() => {
    mockGetUserInventory.mockReset();
    mockGetUserInventory.mockResolvedValue(fullInv);
    mockGetEquipmentRequests.mockReset();
    mockGetEquipmentRequests.mockResolvedValue({ requests: [] });
    mockGetReturnRequests.mockReset();
    mockGetReturnRequests.mockResolvedValue([]);
    mockCreateReturnRequest.mockReset();
    mockCreateReturnRequest.mockResolvedValue({});
  });

  it('says the gear failed to load instead of "nothing issued" and zero tiles, and retries', async () => {
    mockGetUserInventory.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('boom');
    expect(screen.queryByText('Nothing has been issued to you yet.')).not.toBeInTheDocument();
    expect(screen.queryByText(/No active temporary loans/)).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Issued to me' })).not.toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Turnout Coat')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('asks before discarding a return notice the member has filled in', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Turnout Coat');

    await user.click(screen.getByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' }));
    await user.type(screen.getByLabelText('Notes (optional)'), 'Torn sleeve');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Notes (optional)')).toHaveValue('Torn sleeve');
  });

  it('opens the return notice fresh after a cancelled one', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyEquipmentPage />);
    await screen.findByText('Turnout Coat');

    await user.click(screen.getByRole('button', { name: 'Notify quartermaster of return: Turnout Coat' }));
    await user.selectOptions(screen.getByLabelText('Condition'), 'damaged');
    await user.type(screen.getByLabelText('Notes (optional)'), 'Torn sleeve');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    // The question itself is the test above.
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen.queryByLabelText('Condition')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Notify quartermaster of return: Work Gloves' }));
    expect(screen.getByLabelText('Condition')).toHaveValue('good');
    expect(screen.getByLabelText('Notes (optional)')).toHaveValue('');
  });
});
