import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { InventoryVendor, ReorderRequest } from '../../../services/eventServices';

const mockGetReorderRequests = vi.fn();
const mockGetCategories = vi.fn();
const mockGetLowStockItems = vi.fn();
const mockCreateReorderRequest = vi.fn();
const mockUpdateReorderRequest = vi.fn();
const mockTransitionReorderRequest = vi.fn();
const mockGetVendors = vi.fn();
const mockReceiveReorderStock = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getReorderRequests: (...a: unknown[]) => mockGetReorderRequests(...a) as unknown,
    getCategories: (...a: unknown[]) => mockGetCategories(...a) as unknown,
    getLowStockItems: (...a: unknown[]) => mockGetLowStockItems(...a) as unknown,
    createReorderRequest: (...a: unknown[]) => mockCreateReorderRequest(...a) as unknown,
    updateReorderRequest: (...a: unknown[]) => mockUpdateReorderRequest(...a) as unknown,
    transitionReorderRequest: (...a: unknown[]) => mockTransitionReorderRequest(...a) as unknown,
    getVendors: (...a: unknown[]) => mockGetVendors(...a) as unknown,
    receiveReorderStock: (...a: unknown[]) => mockReceiveReorderStock(...a) as unknown,
  },
}));

// The picker searches the catalog through its own service import; its search
// is covered in InventoryItemPicker.test.tsx. Here it only has to hand back a
// pick, show what is linked, and put the field wiring it is given on its
// search input, as the real picker does.
vi.mock('../components/InventoryItemPicker', () => ({
  default: ({
    value,
    onChange,
    controlProps,
  }: {
    value?: string;
    onChange: (id: string | undefined, name?: string) => void;
    controlProps?: Record<string, unknown>;
  }) => (
    <div>
      <input type="text" {...controlProps} />
      <span>{value ? `Linked: ${value}` : 'Not linked'}</span>
      <button type="button" onClick={() => onChange('it-9', 'Nitrile Gloves L')}>
        Pick Nitrile Gloves L
      </button>
      <button type="button" onClick={() => onChange(undefined)}>
        Unlink item
      </button>
    </div>
  ),
}));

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

import ReorderRequestsPage from './ReorderRequestsPage';

const makeReq = (overrides: Partial<ReorderRequest> = {}): ReorderRequest => ({
  id: 'r-1',
  organization_id: 'org-1',
  item_name: 'SCBA Cylinders',
  quantity_requested: 4,
  quantity_received: 0,
  quantity_outstanding: 4,
  version: 1,
  status: 'pending',
  urgency: 'high',
  created_at: '2026-02-01T00:00:00Z',
  updated_at: '2026-02-01T00:00:00Z',
  ...overrides,
});

const makeVendor = (overrides: Partial<InventoryVendor> = {}): InventoryVendor => ({
  id: 'v-1',
  organization_id: 'org-1',
  name: 'Galls',
  is_preferred: false,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  contacts: [
    {
      id: 'c-1',
      organization_id: 'org-1',
      vendor_id: 'v-1',
      name: 'Dana Reyes',
      email: 'dana@galls.test',
      is_primary: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ],
  item_count: 0,
  open_reorder_count: 0,
  ...overrides,
});

// The page renders both a desktop table and mobile cards, so action buttons
// appear twice in jsdom; grab the first match.
const firstButton = (name: string | RegExp): HTMLElement => {
  const [btn] = screen.getAllByRole('button', { name });
  if (!btn) throw new Error(`button not found: ${String(name)}`);
  return btn;
};

// The modal's submit button can share a label with row action buttons; the
// modal renders last in the DOM, so the final match is the submit button.
const lastButton = (name: string | RegExp): HTMLElement => {
  const btns = screen.getAllByRole('button', { name });
  const btn = btns[btns.length - 1];
  if (!btn) throw new Error(`button not found: ${String(name)}`);
  return btn;
};

const firstCombobox = (): HTMLElement => {
  const [el] = screen.getAllByRole('combobox');
  if (!el) throw new Error('combobox not found');
  return el;
};

describe('ReorderRequestsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetReorderRequests.mockResolvedValue([]);
    mockGetCategories.mockResolvedValue([]);
    mockGetLowStockItems.mockResolvedValue([]);
    mockCreateReorderRequest.mockResolvedValue({});
    mockUpdateReorderRequest.mockResolvedValue({});
    mockGetVendors.mockResolvedValue([]);
  });

  it('shows the empty state when there are no requests', async () => {
    renderWithRouter(<ReorderRequestsPage />);
    expect(await screen.findByText('No reorder requests found')).toBeInTheDocument();
  });

  // Was a toast behind an empty table; the failure is now said in the list.
  it('reports a failed load in place of the list', async () => {
    mockGetReorderRequests.mockRejectedValue(new Error('boom'));
    renderWithRouter(<ReorderRequestsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
  });

  it('renders requests', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq()]);
    renderWithRouter(<ReorderRequestsPage />);
    expect((await screen.findAllByText('SCBA Cylinders')).length).toBeGreaterThan(0);
  });

  it('shows the outstanding estimate with a single dollar sign', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ estimated_unit_cost: 250, quantity_requested: 4 })]);
    renderWithRouter(<ReorderRequestsPage />);
    const tile = (await screen.findByText('Est. Outstanding')).parentElement;
    await waitFor(() => expect(tile).toHaveTextContent('$1,000.00'));
    // The icon draws a "$" beside the one formatCurrency already prints.
    expect(tile?.querySelector('.lucide-dollar-sign')).toBeNull();
  });

  it('creates a new reorder request', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findByText('No reorder requests found');

    await user.click(screen.getByRole('button', { name: /New Request/ }));
    await user.type(await screen.findByPlaceholderText('e.g. SCBA Air Cylinders'), 'Hose Couplings');
    await user.click(screen.getByRole('button', { name: 'Create Request' }));

    await waitFor(() => expect(mockCreateReorderRequest).toHaveBeenCalledTimes(1));
    expect(mockCreateReorderRequest.mock.calls[0]?.[0]).toMatchObject({
      item_name: 'Hose Couplings',
    });
    expect((mockCreateReorderRequest.mock.calls[0]?.[0] as Record<string, unknown>).item_id).toBeUndefined();
    expect(mockToastSuccess).toHaveBeenCalledWith('Reorder request created');
  });

  // W41-5: receiving needs a linked item, and nothing on this page set one.
  // Forms review F-8: the visible "Inventory item" text was not tied to the
  // picker's input, whose only name was a placeholder that vanishes on typing.
  it('closes a partly received order the supplier will not finish', async () => {
    const user = userEvent.setup();
    mockGetReorderRequests.mockResolvedValue([
      makeReq({
        status: 'partially_received',
        quantity_requested: 10,
        quantity_received: 7,
        quantity_outstanding: 3,
        version: 4,
      }),
    ]);
    mockTransitionReorderRequest.mockResolvedValue({});
    renderWithRouter(<ReorderRequestsPage />);

    await user.click(await screen.findByRole('button', { name: 'Close short' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('7 of 10 arrived. Close the order without the other 3?');
    await user.click(within(dialog).getByRole('button', { name: 'Close short' }));

    await waitFor(() =>
      expect(mockTransitionReorderRequest).toHaveBeenCalledWith(expect.any(String), {
        action: 'close_short',
        expected_version: 4,
      })
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Order closed');
  });

  it('names the inventory item picker by its label', async () => {
    renderWithRouter(<ReorderRequestsPage />);
    await userEvent.click(await screen.findByRole('button', { name: /New Request/i }));

    expect(await screen.findByRole('textbox', { name: 'Inventory item' })).toBeInTheDocument();
  });

  it('links the picked inventory item, naming the order after it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findByText('No reorder requests found');

    await user.click(screen.getByRole('button', { name: /New Request/ }));
    await user.click(await screen.findByRole('button', { name: 'Pick Nitrile Gloves L' }));
    expect(screen.getByPlaceholderText('e.g. SCBA Air Cylinders')).toHaveValue('Nitrile Gloves L');
    await user.click(screen.getByRole('button', { name: 'Create Request' }));

    await waitFor(() => expect(mockCreateReorderRequest).toHaveBeenCalledTimes(1));
    expect(mockCreateReorderRequest.mock.calls[0]?.[0]).toMatchObject({
      item_id: 'it-9',
      item_name: 'Nitrile Gloves L',
    });
  });

  it('sends the link on every edit, and an explicit null once it is removed', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ status: 'pending', item_id: 'it-1' })]);
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');

    await user.click(firstButton('Edit'));
    expect(await screen.findByText('Linked: it-1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unlink item' }));
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateReorderRequest).toHaveBeenCalledTimes(1));
    expect(mockUpdateReorderRequest.mock.calls[0]?.[1]).toMatchObject({ item_id: null });
  });

  it('sends a changed category on edit, and an explicit null once it is cleared', async () => {
    mockGetCategories.mockResolvedValue([
      { id: 'cat-1', name: 'Breathing Air' },
      { id: 'cat-2', name: 'Hand Protection' },
    ]);
    mockGetReorderRequests.mockResolvedValue([makeReq({ status: 'pending', category_id: 'cat-1' })]);
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');

    await user.click(firstButton('Edit'));
    const category = await screen.findByLabelText('Category');
    await screen.findByRole('option', { name: 'Hand Protection' });
    await user.selectOptions(category, 'cat-2');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateReorderRequest).toHaveBeenCalledTimes(1));
    expect(mockUpdateReorderRequest.mock.calls[0]?.[1]).toMatchObject({ category_id: 'cat-2' });

    await user.click(firstButton('Edit'));
    await user.selectOptions(await screen.findByLabelText('Category'), '');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateReorderRequest).toHaveBeenCalledTimes(2));
    expect(mockUpdateReorderRequest.mock.calls[1]?.[1]).toMatchObject({ category_id: null });
  });

  it('edits a pending request', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ status: 'pending' })]);
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');

    await user.click(firstButton('Edit'));
    expect(await screen.findByText('Edit Reorder Request')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateReorderRequest).toHaveBeenCalledTimes(1));
    expect(mockUpdateReorderRequest.mock.calls[0]?.[0]).toBe('r-1');
  });

  it('saves the rest of an edit and keeps a refused field flagged, open', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ status: 'pending' })]);
    mockUpdateReorderRequest
      .mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ field: 'vendor', message: 'Value is too long.' }] } },
      })
      .mockResolvedValueOnce({});
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');
    await user.click(firstButton('Edit'));
    await user.type(await screen.findByRole('textbox', { name: 'Notes' }), 'Rush');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateReorderRequest).toHaveBeenCalledTimes(2));
    const second = mockUpdateReorderRequest.mock.calls[1]?.[1] as Record<string, unknown>;
    expect(second).not.toHaveProperty('vendor');
    expect(second).not.toHaveProperty('vendor_id');
    expect(second).toMatchObject({ notes: expect.stringContaining('Rush') as string });
    expect(screen.getByRole('alert')).toHaveTextContent('Reorder request saved, except vendor.');
    expect(mockToastSuccess).not.toHaveBeenCalledWith('Reorder request updated');
  });

  it('asks before Cancel discards a new request', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await user.click((await screen.findAllByRole('button', { name: /New Request/ }))[0] as HTMLElement);
    await user.type(await screen.findByPlaceholderText('e.g. SCBA Air Cylinders'), 'Gloves');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByPlaceholderText('e.g. SCBA Air Cylinders')).toHaveValue('Gloves');
  });

  it('shows and invokes only the contextual next-state action', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ status: 'approved' })]);
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');

    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    await user.click(firstButton('Mark ordered'));
    expect(await screen.findByRole('heading', { name: 'Mark ordered' })).toBeInTheDocument();
    await user.click(lastButton('Mark ordered'));

    await waitFor(() => expect(mockTransitionReorderRequest).toHaveBeenCalledTimes(1));
    expect(mockTransitionReorderRequest).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({ action: 'mark_ordered', expected_version: 1 })
    );
  });

  it('shows the linked vendor name in preference to the free-text one', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ vendor: 'galls inc', vendor_name: 'Galls' })]);
    renderWithRouter(<ReorderRequestsPage />);

    expect((await screen.findAllByText('Galls')).length).toBeGreaterThan(0);
    expect(screen.queryByText('galls inc')).not.toBeInTheDocument();
  });

  it('marks a row whose vendor was only typed in', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ vendor: 'Corner Medical Supply' })]);
    renderWithRouter(<ReorderRequestsPage />);

    // Muted on screen; said out loud for anyone who cannot see the styling.
    expect((await screen.findAllByText('(not on the vendor list)')).length).toBeGreaterThan(0);
  });

  it('links a new request to the picked vendor and prefills its contact', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findByText('No reorder requests found');

    await user.click(screen.getByRole('button', { name: /New Request/ }));
    await user.type(await screen.findByPlaceholderText('e.g. SCBA Air Cylinders'), 'Hose Couplings');
    await user.selectOptions(screen.getByLabelText('Vendor'), 'v-1');
    await user.click(screen.getByRole('button', { name: 'Create Request' }));

    await waitFor(() => expect(mockCreateReorderRequest).toHaveBeenCalledTimes(1));
    expect(mockCreateReorderRequest.mock.calls[0]?.[0]).toMatchObject({
      vendor_id: 'v-1',
      vendor_contact: 'dana@galls.test',
    });
  });

  it('sends an explicit null when an edit unlinks the vendor', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    mockGetReorderRequests.mockResolvedValue([makeReq({ vendor_id: 'v-1', vendor_name: 'Galls' })]);
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');

    await user.click(firstButton('Edit'));
    await screen.findByText('Edit Reorder Request');
    await user.selectOptions(screen.getByLabelText('Vendor'), '');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateReorderRequest).toHaveBeenCalledTimes(1));
    expect(mockUpdateReorderRequest.mock.calls[0]?.[1]).toMatchObject({ vendor_id: null });
  });

  it('clears the typed-in name when an edit links a vendor', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    mockGetReorderRequests.mockResolvedValue([makeReq({ vendor: 'galls inc', vendor_contact: 'someone@old.test' })]);
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');

    await user.click(firstButton('Edit'));
    await screen.findByText('Edit Reorder Request');
    await user.selectOptions(screen.getByLabelText('Vendor'), 'v-1');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    // Without the explicit null the old supplier survives the link and
    // reappears the moment the vendor is unlinked again.
    await waitFor(() => expect(mockUpdateReorderRequest).toHaveBeenCalledTimes(1));
    expect(mockUpdateReorderRequest.mock.calls[0]?.[1]).toMatchObject({ vendor: null, vendor_id: 'v-1' });
  });

  it('still names a vendor that has since been deactivated', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor({ id: 'v-9', name: 'Cascade Fire', is_active: false })]);
    mockGetReorderRequests.mockResolvedValue([makeReq({ vendor_id: 'v-9', vendor_name: 'Cascade Fire' })]);
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');

    await user.click(firstButton('Edit'));
    await screen.findByText('Edit Reorder Request');

    // Offered as "(inactive)" rather than dropping out of the list, which would
    // read as unlinked while still submitting the old id.
    expect(screen.getByRole('option', { name: 'Cascade Fire (inactive)' })).toBeInTheDocument();
    expect(screen.getByLabelText('Vendor')).toHaveValue('v-9');
  });

  it('fetches inactive vendors so an existing link can still be named', async () => {
    renderWithRouter(<ReorderRequestsPage />);
    await waitFor(() => expect(mockGetVendors).toHaveBeenCalledWith({ active_only: false }));
  });

  it('refetches with the selected status filter', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findByText('No reorder requests found');

    await user.selectOptions(firstCombobox(), 'approved');

    await waitFor(() =>
      expect(mockGetReorderRequests).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'approved' }))
    );
  });
});

/**
 * Arriving from the inventory hub's "Needs attention" queue.
 *
 * Two different links land here, and they mean different things: an overdue
 * delivery names a request that exists, while a low-stock row names a category
 * that has no request yet — which is the whole reason it is on the queue.
 *
 * Own block, own resets: `vi.clearAllMocks()` leaves implementations in place,
 * so a block that configures nothing runs on its neighbour's (CLAUDE.md #28).
 */
describe('ReorderRequestsPage — opened from the attention queue', () => {
  const lowStock = {
    category_id: 'cat-9',
    category_name: 'Nitrile Gloves',
    current_stock: 2,
    threshold: 10,
    items: [{ id: 'it-9', name: 'Nitrile Gloves L', quantity: 2 }],
  };

  beforeEach(() => {
    mockGetReorderRequests.mockReset();
    mockGetReorderRequests.mockResolvedValue([makeReq({ id: 'ro-7', item_name: 'SCBA Cylinders', status: 'ordered' })]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockGetLowStockItems.mockReset();
    mockGetLowStockItems.mockResolvedValue([lowStock]);
    mockGetVendors.mockReset();
    mockGetVendors.mockResolvedValue([]);
    mockCreateReorderRequest.mockReset();
    mockCreateReorderRequest.mockResolvedValue({});
    mockUpdateReorderRequest.mockReset();
    mockUpdateReorderRequest.mockResolvedValue({});
    mockReceiveReorderStock.mockReset();
    mockReceiveReorderStock.mockResolvedValue({});
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  it('names the refresh button and both filters', async () => {
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findByText('SCBA Cylinders');

    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by status' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by urgency' })).toBeInTheDocument();
  });

  it('opens the named delivery straight on Receive stock', async () => {
    // The queue row's action reads "Receive"; landing on a generic dialog, or
    // on the unfiltered list, would make the reader choose again.
    window.history.pushState({}, '', '/inventory/admin/reorder?request=ro-7');
    renderWithRouter(<ReorderRequestsPage />);

    // Scoped to the dialog: an ordered row carries a "Receive stock" button
    // of its own, so a bare text query would pass without a dialog at all.
    expect(await screen.findByRole('dialog', { name: 'Receive stock' })).toBeInTheDocument();
  });

  // The server refuses a receipt for an order with no linked item (W41-5), so
  // an unlinked order is linked here, at receipt, before any stock posts.
  it('asks for the item before an unlinked request can be received', async () => {
    const user = userEvent.setup();
    window.history.pushState({}, '', '/inventory/admin/reorder?request=ro-7');
    renderWithRouter(<ReorderRequestsPage />);

    const dialog = await screen.findByRole('dialog', { name: 'Receive stock' });
    expect(within(dialog).getByText(/isn.t linked to an inventory item yet/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox', { name: /Storage location/ })).not.toBeInTheDocument();
    // The button stays pressable and says what is missing (forms review F-3).
    await user.click(within(dialog).getByRole('button', { name: 'Receive stock' }));
    const item = within(dialog).getByRole('textbox', { name: 'Inventory item' });
    expect(item).toHaveAttribute('aria-required', 'true');
    expect(item).toHaveAccessibleDescription('Choose the inventory item the stock goes onto.');
    expect(item).toHaveFocus();
    expect(mockReceiveReorderStock).not.toHaveBeenCalled();
    expect(mockUpdateReorderRequest).not.toHaveBeenCalled();
  });

  it('links the picked item and then receives against it', async () => {
    const user = userEvent.setup();
    window.history.pushState({}, '', '/inventory/admin/reorder?request=ro-7');
    renderWithRouter(<ReorderRequestsPage />);

    const dialog = await screen.findByRole('dialog', { name: 'Receive stock' });
    await user.click(within(dialog).getByRole('button', { name: 'Pick Nitrile Gloves L' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Storage location' }), 'Shelf A');
    await user.type(within(dialog).getByRole('spinbutton', { name: 'Unit cost ($)' }), '9.99');
    await user.click(within(dialog).getByRole('button', { name: 'Receive stock' }));

    await waitFor(() => expect(mockReceiveReorderStock).toHaveBeenCalledTimes(1));
    expect(mockUpdateReorderRequest).toHaveBeenCalledWith('ro-7', { item_id: 'it-9' });
    // Linked first: the receipt is refused for an unlinked order.
    const linkOrder = mockUpdateReorderRequest.mock.invocationCallOrder[0] ?? Infinity;
    const receiveOrder = mockReceiveReorderStock.mock.invocationCallOrder[0] ?? -Infinity;
    expect(linkOrder).toBeLessThan(receiveOrder);
    expect(mockReceiveReorderStock.mock.calls[0]?.[1]).toMatchObject({ quantity: 4, storage_location: 'Shelf A' });
  });

  it('names and marks the fields a linked request needs to receive', async () => {
    mockGetReorderRequests.mockResolvedValue([
      makeReq({ id: 'ro-7', item_name: 'SCBA Cylinders', status: 'ordered', item_id: 'it-1' }),
    ]);
    window.history.pushState({}, '', '/inventory/admin/reorder?request=ro-7');
    renderWithRouter(<ReorderRequestsPage />);

    const dialog = await screen.findByRole('dialog', { name: 'Receive stock' });
    // The dialog opens before its effect seeds the outstanding quantity, so a
    // loaded run can catch it between the two with the field still empty.
    await waitFor(() => expect(within(dialog).getByRole('spinbutton', { name: 'Quantity received' })).toHaveValue(4));
    expect(within(dialog).getByRole('textbox', { name: 'Storage location' })).toBeRequired();
    expect(within(dialog).getByRole('spinbutton', { name: 'Unit cost ($)' })).toBeRequired();
    expect(within(dialog).getByRole('button', { name: 'Receive stock' })).toBeEnabled();
  });

  describe('receive stock dialog refusing a save', () => {
    beforeEach(() => {
      mockGetReorderRequests.mockReset();
      mockGetReorderRequests.mockResolvedValue([
        makeReq({ id: 'ro-7', item_name: 'SCBA Cylinders', status: 'ordered', item_id: 'it-1' }),
      ]);
      mockReceiveReorderStock.mockReset();
      mockReceiveReorderStock.mockResolvedValue({});
      mockToastError.mockReset();
      window.history.pushState({}, '', '/inventory/admin/reorder?request=ro-7');
    });

    const openReceive = async () => {
      renderWithRouter(<ReorderRequestsPage />);
      const dialog = await screen.findByRole('dialog', { name: 'Receive stock' });
      await waitFor(() =>
        expect(within(dialog).getByRole('spinbutton', { name: /^Quantity received/ })).toHaveValue(4)
      );
      return dialog;
    };

    it('names each missing receipt field under it and focuses the first', async () => {
      const user = userEvent.setup();
      const dialog = await openReceive();
      await user.clear(within(dialog).getByRole('spinbutton', { name: /^Quantity received/ }));
      await user.click(within(dialog).getByRole('button', { name: 'Receive stock' }));

      const qty = within(dialog).getByRole('spinbutton', { name: /^Quantity received/ });
      expect(qty).toHaveAttribute('aria-invalid', 'true');
      expect(qty).toHaveAccessibleDescription('Enter a quantity above 0.');
      expect(qty).toHaveFocus();
      const location = within(dialog).getByRole('textbox', { name: /^Storage location/ });
      expect(location).toHaveAttribute('aria-invalid', 'true');
      expect(location).toHaveAccessibleDescription('Enter where the stock is being put away.');
      expect(within(dialog).getByRole('spinbutton', { name: /^Unit cost/ })).toHaveAccessibleDescription(
        'Enter a unit cost of 0 or more.'
      );
      expect(mockReceiveReorderStock).not.toHaveBeenCalled();
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it('puts a 422 on the field the server names', async () => {
      mockReceiveReorderStock.mockRejectedValue({
        response: { status: 422, data: { detail: [{ field: 'storage_location', message: 'Value is too long.' }] } },
      });
      const user = userEvent.setup();
      const dialog = await openReceive();
      await user.type(within(dialog).getByRole('textbox', { name: /^Storage location/ }), 'Shelf A');
      await user.type(within(dialog).getByRole('spinbutton', { name: /^Unit cost/ }), '9.99');
      await user.click(within(dialog).getByRole('button', { name: 'Receive stock' }));

      const location = await within(dialog).findByRole('textbox', {
        name: /^Storage location/,
        description: 'Value is too long.',
      });
      expect(location).toHaveFocus();
    });

    it('shows a server failure inside the dialog rather than as a toast', async () => {
      mockReceiveReorderStock.mockRejectedValue(new Error('Order changed since you opened it'));
      const user = userEvent.setup();
      const dialog = await openReceive();
      await user.type(within(dialog).getByRole('textbox', { name: /^Storage location/ }), 'Shelf A');
      await user.type(within(dialog).getByRole('spinbutton', { name: /^Unit cost/ }), '9.99');
      await user.click(within(dialog).getByRole('button', { name: 'Receive stock' }));

      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Order changed since you opened it');
      expect(mockToastError).not.toHaveBeenCalled();
    });
  });

  describe('new reorder request dialog refusing a save', () => {
    beforeEach(() => {
      mockGetReorderRequests.mockReset();
      mockGetReorderRequests.mockResolvedValue([]);
      window.history.pushState({}, '', '/inventory/admin/reorder');
      mockCreateReorderRequest.mockReset();
      mockCreateReorderRequest.mockResolvedValue({});
      mockToastError.mockReset();
    });

    const openCreate = async (user: ReturnType<typeof userEvent.setup>) => {
      renderWithRouter(<ReorderRequestsPage />);
      await screen.findByText('No reorder requests found');
      await user.click(screen.getByRole('button', { name: /New Request/ }));
      return screen.findByRole('dialog', { name: 'New Reorder Request' });
    };

    it('names the missing item name and quantity under their fields and focuses the first', async () => {
      const user = userEvent.setup();
      const dialog = await openCreate(user);
      await user.clear(within(dialog).getByRole('spinbutton', { name: /^Quantity/ }));
      await user.click(within(dialog).getByRole('button', { name: 'Create Request' }));

      const name = within(dialog).getByRole('textbox', { name: /^Item Name/ });
      expect(name).toHaveAttribute('aria-invalid', 'true');
      expect(name).toHaveAttribute('aria-required', 'true');
      expect(name).toHaveAccessibleDescription('Enter the item name.');
      expect(name).toHaveFocus();
      expect(within(dialog).getByRole('spinbutton', { name: /^Quantity/ })).toHaveAccessibleDescription(
        'Enter a quantity of at least 1.'
      );
      expect(mockCreateReorderRequest).not.toHaveBeenCalled();
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it('puts a 422 on the field the server names', async () => {
      mockCreateReorderRequest.mockRejectedValue({
        response: { status: 422, data: { detail: [{ field: 'vendor_contact', message: 'Value is too long.' }] } },
      });
      const user = userEvent.setup();
      const dialog = await openCreate(user);
      await user.type(within(dialog).getByRole('textbox', { name: /^Item Name/ }), 'Hose Couplings');
      await user.click(within(dialog).getByRole('button', { name: 'Create Request' }));

      const contact = await within(dialog).findByRole('textbox', {
        name: /^Vendor Contact/,
        description: 'Value is too long.',
      });
      expect(contact).toHaveFocus();
    });

    it('shows a server failure inside the dialog rather than as a toast', async () => {
      mockCreateReorderRequest.mockRejectedValue(new Error('Reorder service unavailable'));
      const user = userEvent.setup();
      const dialog = await openCreate(user);
      await user.type(within(dialog).getByRole('textbox', { name: /^Item Name/ }), 'Hose Couplings');
      await user.click(within(dialog).getByRole('button', { name: 'Create Request' }));

      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Reorder service unavailable');
      expect(mockToastError).not.toHaveBeenCalled();
    });
  });

  it('does nothing for a request that is no longer listed', async () => {
    window.history.pushState({}, '', '/inventory/admin/reorder?request=gone');
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findByText('SCBA Cylinders');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens the order form pre-filled for a category that is short', async () => {
    // A low-stock row names a category, not a request — there is nothing to
    // open, so the useful landing is the order this officer came to place.
    window.history.pushState({}, '', '/inventory/admin/reorder?category=cat-9');
    renderWithRouter(<ReorderRequestsPage />);

    expect(await screen.findByText('New Reorder Request')).toBeInTheDocument();
    // findBy, not getBy: the heading renders as soon as the modal opens, but
    // the pre-fill waits on the low-stock response that names the item and
    // supplies the shortfall. A synchronous query here asserts the form is
    // populated in the same tick the modal appeared, which is only true when
    // that response has already landed -- so it passed locally and failed on a
    // loaded CI runner.
    expect(await screen.findByDisplayValue('Nitrile Gloves L')).toBeInTheDocument();
    // 10 par less 2 on hand — the shortfall, which is what to order.
    expect(screen.getByDisplayValue('8')).toBeInTheDocument();
    // The alert carries the item's id, so the order is linked and receivable.
    expect(screen.getByText('Linked: it-9')).toBeInTheDocument();
  });

  it('does nothing for a category with no low-stock alert', async () => {
    window.history.pushState({}, '', '/inventory/admin/reorder?category=cat-none');
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findByText('SCBA Cylinders');

    expect(screen.queryByText('New Reorder Request')).not.toBeInTheDocument();
  });
});

describe('ReorderRequestsPage — failed, empty and overtaken searches', () => {
  beforeEach(() => {
    mockGetReorderRequests.mockReset();
    mockGetReorderRequests.mockResolvedValue([makeReq()]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockGetLowStockItems.mockReset();
    mockGetLowStockItems.mockResolvedValue([]);
    mockGetVendors.mockReset();
    mockGetVendors.mockResolvedValue([]);
  });

  it('says the list failed instead of "No reorder requests found", and retries', async () => {
    mockGetReorderRequests.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('boom');
    expect(screen.queryByText('No reorder requests found')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create First Request' })).not.toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect((await screen.findAllByText('SCBA Cylinders')).length).toBeGreaterThan(0);
  });

  it('says a search matched nothing rather than offering the first request', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');

    mockGetReorderRequests.mockResolvedValue([]);
    await user.type(screen.getByLabelText('Search by item, vendor or order number'), 'zzz');
    expect(await screen.findByText('No reorder requests match these filters')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create First Request' })).not.toBeInTheDocument();
  });

  it('drops a slower answer for an earlier search', async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    mockGetReorderRequests.mockImplementation((params: { search?: string }) => {
      if (params.search === 's')
        return new Promise((resolve) => {
          releaseFirst = resolve;
        });
      if (params.search === 'sa') return Promise.resolve([makeReq({ id: 'r-2', item_name: 'Saw Blades' })]);
      return Promise.resolve([makeReq()]);
    });
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findAllByText('SCBA Cylinders');

    await user.type(screen.getByLabelText('Search by item, vendor or order number'), 's');
    await waitFor(() =>
      expect(mockGetReorderRequests).toHaveBeenLastCalledWith(expect.objectContaining({ search: 's' }))
    );
    await user.type(screen.getByLabelText('Search by item, vendor or order number'), 'a');
    await screen.findAllByText('Saw Blades');

    await act(async () => {
      releaseFirst([makeReq({ id: 'r-3', item_name: 'Smoke Detectors' })]);
      await Promise.resolve();
    });
    expect(screen.queryAllByText('Smoke Detectors')).toHaveLength(0);
    expect(screen.getAllByText('Saw Blades').length).toBeGreaterThan(0);
  });
});

describe('ReorderRequestsPage figures and next steps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const m of [mockGetReorderRequests, mockGetCategories, mockGetLowStockItems, mockGetVendors]) m.mockReset();
    mockTransitionReorderRequest.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockGetLowStockItems.mockResolvedValue([]);
    mockGetVendors.mockResolvedValue([]);
    mockTransitionReorderRequest.mockResolvedValue({});
  });

  it('counts a part-received order as on order, at the cost of what is still to come', async () => {
    mockGetReorderRequests.mockResolvedValue([
      makeReq({
        status: 'partially_received',
        quantity_requested: 10,
        quantity_received: 8,
        quantity_outstanding: 2,
        estimated_unit_cost: 5,
      }),
    ]);
    renderWithRouter(<ReorderRequestsPage />);

    expect(await screen.findByText('$10.00')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'On Order' })).toHaveTextContent('1');
  });

  it('does not offer to cancel an order whose stock has started arriving', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ status: 'partially_received', quantity_received: 1 })]);
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findByText('SCBA Cylinders');

    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.getByText('High', { selector: 'span' })).toBeInTheDocument();
  });

  it.each([
    ['pending', 'Approve'],
    ['approved', 'Mark ordered'],
    ['partially_received', 'Receive stock'],
  ] as const)('opens a linked %s request on the step it is waiting for', async (status, title) => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ status })]);
    window.history.pushState({}, '', '/?request=r-1');
    renderWithRouter(<ReorderRequestsPage />);

    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
  });

  it('opens nothing for a linked request that is finished', async () => {
    mockGetReorderRequests.mockResolvedValue([makeReq({ status: 'received' })]);
    window.history.pushState({}, '', '/?request=r-1');
    renderWithRouter(<ReorderRequestsPage />);
    await screen.findByText('SCBA Cylinders');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('names an inactive linked vendor when ordering, and sends a cleared one', async () => {
    mockGetVendors.mockResolvedValue([makeVendor({ is_active: false })]);
    mockGetReorderRequests.mockResolvedValue([makeReq({ status: 'approved', vendor_id: 'v-1' })]);
    const user = userEvent.setup();
    renderWithRouter(<ReorderRequestsPage />);
    await user.click(await screen.findByRole('button', { name: 'Mark ordered' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark ordered' });
    const vendor = within(dialog).getByRole('combobox', { name: /Vendor/ });
    expect(within(vendor).getByRole('option', { name: 'Galls (inactive)' })).toBeInTheDocument();
    await user.selectOptions(vendor, '');
    await user.click(within(dialog).getByRole('button', { name: 'Mark ordered' }));

    await waitFor(() =>
      expect(mockTransitionReorderRequest).toHaveBeenCalledWith(
        'r-1',
        expect.objectContaining({ vendor_id: null, purchase_order_number: null })
      )
    );
  });
});
