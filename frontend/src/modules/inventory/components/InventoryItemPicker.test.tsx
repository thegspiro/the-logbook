/**
 * Linking a checklist position to the catalog, and adding to the catalog when
 * there is nothing to link to.
 *
 * The rule these exist to protect is the one that is easy to break by
 * accident: a catalog row is shared by every place the item is stocked, so the
 * position's own numbers must never ride along with it. A test that only
 * proved "an item was created" would pass while a required quantity leaked
 * onto the shared row, so these assert on the exact payload.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetItems = vi.fn();
const mockGetItem = vi.fn();
const mockCreateItemIfAbsent = vi.fn();

vi.mock('@/services/inventoryService', () => ({
  inventoryService: {
    getItems: (...a: unknown[]) => mockGetItems(...a) as unknown,
    getItem: (...a: unknown[]) => mockGetItem(...a) as unknown,
    createItemIfAbsent: (...a: unknown[]) => mockCreateItemIfAbsent(...a) as unknown,
  },
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]) => mockToastSuccess(...a) as unknown,
    error: (...a: unknown[]) => mockToastError(...a) as unknown,
  },
}));

import InventoryItemPicker from './InventoryItemPicker';

const catalogItem = (over: Record<string, unknown> = {}) => ({
  id: 'inv-1',
  name: 'Gauze Pads, 4x4 Sterile',
  manufacturer: 'Dynarex',
  model_number: '3111',
  ...over,
});

const emptyResults = { items: [], total: 0, skip: 0, limit: 10 };

describe('InventoryItemPicker', () => {
  const onChange = vi.fn();

  beforeEach(() => {
    onChange.mockReset();
    mockGetItems.mockReset();
    mockGetItem.mockReset();
    mockCreateItemIfAbsent.mockReset();
    mockToastSuccess.mockReset();
    mockToastError.mockReset();
    mockGetItems.mockResolvedValue(emptyResults);
    mockGetItem.mockResolvedValue(catalogItem());
    mockCreateItemIfAbsent.mockResolvedValue({
      item: catalogItem({ id: 'inv-new', name: 'Code Oxygen Cylinder' }),
      created: true,
    });
  });

  const typeSearch = async (text: string) => {
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText('Search inventory to link…'), text);
    return user;
  };

  it('says a linked name is loading, then that it could not be loaded', async () => {
    let refuse: (reason: Error) => void = () => undefined;
    mockGetItem.mockReturnValue(
      new Promise((_resolve, reject) => {
        refuse = reject;
      })
    );
    render(<InventoryItemPicker value="inv-1" onChange={onChange} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();

    refuse(new Error('offline'));
    expect(await screen.findByText('Linked item (its name could not be loaded)')).toBeInTheDocument();
  });

  it('names its search box when no field label does', () => {
    render(<InventoryItemPicker onChange={onChange} />);
    expect(screen.getByRole('textbox', { name: 'Search inventory to link…' })).toBeInTheDocument();
  });

  describe('without permission to write to the catalog', () => {
    it('dead-ends on the empty state rather than offering to create', async () => {
      render(<InventoryItemPicker onChange={onChange} />);
      await typeSearch('Code Oxygen Cylinder');

      expect(await screen.findByText('No matching items.')).toBeInTheDocument();
      expect(screen.queryByText(/Create .* in inventory/)).not.toBeInTheDocument();
    });
  });

  describe('with inventory.manage', () => {
    it('offers to create the typed name when the catalog has no match', async () => {
      render(<InventoryItemPicker onChange={onChange} canCreateInventory />);
      await typeSearch('Code Oxygen Cylinder');

      expect(await screen.findByText('Create “Code Oxygen Cylinder” in inventory')).toBeInTheDocument();
      expect(screen.queryByText('No matching items.')).not.toBeInTheDocument();
    });

    it('does not offer to create a duplicate of an exact match', async () => {
      mockGetItems.mockResolvedValue({
        items: [catalogItem({ name: 'Code Oxygen Cylinder' })],
        total: 1,
        skip: 0,
        limit: 10,
      });
      render(<InventoryItemPicker onChange={onChange} canCreateInventory />);
      await typeSearch('code oxygen cylinder');

      expect(await screen.findByText('Code Oxygen Cylinder')).toBeInTheDocument();
      expect(screen.queryByText(/Create .* in inventory/)).not.toBeInTheDocument();
    });

    it('creates a bare pool row with nothing on hand, and links it', async () => {
      render(<InventoryItemPicker onChange={onChange} canCreateInventory createTrackingType="pool" />);
      const user = await typeSearch('Code Oxygen Cylinder');

      await user.click(await screen.findByText('Create “Code Oxygen Cylinder” in inventory'));

      await waitFor(() => expect(mockCreateItemIfAbsent).toHaveBeenCalledTimes(1));
      // The whole payload, not a subset: this is the assertion that catches a
      // required quantity, critical minimum or reorder point being added later.
      expect(mockCreateItemIfAbsent).toHaveBeenCalledWith({
        name: 'Code Oxygen Cylinder',
        tracking_type: 'pool',
        quantity: 0,
      });
      expect(onChange).toHaveBeenCalledWith('inv-new', 'Code Oxygen Cylinder');
      expect(mockToastSuccess).toHaveBeenCalled();
    });

    it('creates an individually tracked row for a non-count position', async () => {
      render(<InventoryItemPicker onChange={onChange} canCreateInventory createTrackingType="individual" />);
      const user = await typeSearch('Code Oxygen Cylinder');

      await user.click(await screen.findByText('Create “Code Oxygen Cylinder” in inventory'));

      await waitFor(() => expect(mockCreateItemIfAbsent).toHaveBeenCalledTimes(1));
      expect(mockCreateItemIfAbsent).toHaveBeenCalledWith({
        name: 'Code Oxygen Cylinder',
        tracking_type: 'individual',
        quantity: 1,
      });
    });

    it('links the existing row when the name was already on file', async () => {
      // The search cannot see medical stock or past its first page, so the
      // server decides — and hands back the row to link rather than filing a
      // second one beside it.
      mockCreateItemIfAbsent.mockResolvedValue({
        item: catalogItem({ id: 'inv-existing', name: 'Gauze Pads, 4x4 Sterile' }),
        created: false,
      });
      render(<InventoryItemPicker onChange={onChange} canCreateInventory />);
      const user = await typeSearch('gauze pads 4x4 sterile');

      await user.click(await screen.findByText('Create “gauze pads 4x4 sterile” in inventory'));

      await waitFor(() => expect(onChange).toHaveBeenCalledWith('inv-existing', 'Gauze Pads, 4x4 Sterile'));
      expect(mockToastSuccess).toHaveBeenCalledWith(expect.stringContaining('already in the catalog'));
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it('links an existing item instead of creating a second one', async () => {
      mockGetItems.mockResolvedValue({ items: [catalogItem()], total: 1, skip: 0, limit: 10 });
      render(<InventoryItemPicker onChange={onChange} canCreateInventory />);
      const user = await typeSearch('Gauze');

      await user.click(await screen.findByText('Gauze Pads, 4x4 Sterile'));

      expect(onChange).toHaveBeenCalledWith('inv-1', 'Gauze Pads, 4x4 Sterile');
      expect(mockCreateItemIfAbsent).not.toHaveBeenCalled();
    });

    it('does not offer creation when the search itself failed', async () => {
      // A failed search proves nothing about the catalog. Offering to add to a
      // catalog we could not reach reads as a promise the next click may not
      // keep.
      mockGetItems.mockRejectedValue(new Error('Network Error'));
      render(<InventoryItemPicker onChange={onChange} canCreateInventory />);
      await typeSearch('Code Oxygen Cylinder');

      expect(await screen.findByText(/Couldn’t search the catalog/)).toBeInTheDocument();
      expect(screen.queryByText(/Create .* in inventory/)).not.toBeInTheDocument();
      expect(screen.queryByText('No matching items.')).not.toBeInTheDocument();
    });

    it('locks the results while a create is in flight', async () => {
      // Left enabled, a slow create gave the user time to pick a result — and
      // the create's response then replaced their choice with the new row,
      // leaving the extra catalog entry behind.
      let release!: (value: { item: unknown; created: boolean }) => void;
      mockCreateItemIfAbsent.mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        })
      );
      mockGetItems.mockResolvedValue({ items: [catalogItem()], total: 1, skip: 0, limit: 10 });
      render(<InventoryItemPicker onChange={onChange} canCreateInventory />);
      const user = await typeSearch('Gauze');

      await user.click(await screen.findByText('Create “Gauze” in inventory'));

      await waitFor(() => expect(screen.getByRole('button', { name: /Gauze Pads, 4x4 Sterile/ })).toBeDisabled());

      release({ item: catalogItem({ id: 'inv-new', name: 'Gauze' }), created: true });
      await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
      expect(onChange).toHaveBeenCalledWith('inv-new', 'Gauze');
    });

    it('reports a failed create and leaves the position unlinked', async () => {
      mockCreateItemIfAbsent.mockRejectedValue(new Error('Boom'));
      render(<InventoryItemPicker onChange={onChange} canCreateInventory />);
      const user = await typeSearch('Code Oxygen Cylinder');

      await user.click(await screen.findByText('Create “Code Oxygen Cylinder” in inventory'));

      await waitFor(() => expect(mockToastError).toHaveBeenCalled());
      expect(onChange).not.toHaveBeenCalled();
    });
  });
});
