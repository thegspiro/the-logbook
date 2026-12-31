import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InventoryCategory, InventoryItem, InventoryVendor, StorageAreaResponse } from '../types';

const mockCreateItem = vi.fn();
const mockUpdateItem = vi.fn();
const mockCreateSizeVariants = vi.fn();
const mockGetVendors = vi.fn();
const mockGetVariantGroups = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    createItem: (...a: unknown[]) => mockCreateItem(...a) as unknown,
    updateItem: (...a: unknown[]) => mockUpdateItem(...a) as unknown,
    createSizeVariants: (...a: unknown[]) => mockCreateSizeVariants(...a) as unknown,
    getVendors: (...a: unknown[]) => mockGetVendors(...a) as unknown,
    getVariantGroups: (...a: unknown[]) => mockGetVariantGroups(...a) as unknown,
  },
}));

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

import { useAuthStore } from '../../../stores/authStore';
import { ItemFormModal } from './ItemFormModal';
import { createMockApiError } from '../../../test/utils';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

// The dialog asks before discarding typed input (forms review F-6), which
// needs the app shell's ConfirmProvider.
const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ConfirmProvider });

// PPE carries every maintenance field, so the Condition control shows for it
// however the item is tracked.
const ppeCategory: InventoryCategory = {
  id: 'cat-ppe',
  organization_id: 'org-1',
  name: 'Turnout Gear',
  item_type: 'ppe',
  requires_assignment: false,
  requires_serial_number: false,
  requires_maintenance: false,
  nfpa_tracking_enabled: false,
  allow_self_checkout: false,
  self_checkout_loan_days: null,
  active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const baseProps = {
  onClose: vi.fn(),
  onSaved: vi.fn(),
  categories: [],
  locations: [],
  storageAreas: [],
};

const ppeProps = { ...baseProps, categories: [ppeCategory] };

const makeItem = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'it-1',
  organization_id: 'org-1',
  name: 'Old Drill',
  condition: 'good',
  status: 'available',
  tracking_type: 'individual',
  quantity: 1,
  quantity_issued: 0,
  active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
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
  contacts: [],
  item_count: 0,
  open_reorder_count: 0,
  ...overrides,
});

// The Name field has no associated label; it is the first textbox in the form.
const nameInput = (): HTMLElement => {
  const [el] = screen.getAllByRole('textbox');
  if (!el) throw new Error('name input not found');
  return el;
};

describe('ItemFormModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateItem.mockResolvedValue({});
    mockUpdateItem.mockResolvedValue({});
    mockCreateSizeVariants.mockResolvedValue({ created_count: 1, items: [] });
    mockGetVendors.mockResolvedValue([]);
    mockGetVariantGroups.mockReset();
    mockGetVariantGroups.mockResolvedValue([]);
  });

  it('explains what each tracking type means, following the choice', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen />);

    const select = screen.getByRole('combobox', { name: 'Tracking Type' });
    expect(select).toHaveAccessibleDescription(/Individual: one record per physical item/);

    await user.selectOptions(select, 'pool');
    expect(select).toHaveAccessibleDescription(/Pool: one record for a stock of identical items/);
  });

  it('asks before Escape or Cancel discards a typed name, and closes a clean form at once', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    const view = render(<ItemFormModal {...baseProps} isOpen onClose={onClose} />);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    onClose.mockClear();

    render(<ItemFormModal {...baseProps} isOpen onClose={onClose} />);
    await user.type(nameInput(), 'Halligan');
    fireEvent.keyDown(document, { key: 'Escape' });
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(nameInput()).toHaveValue('Halligan');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when closed', () => {
    render(<ItemFormModal {...baseProps} isOpen={false} />);
    expect(screen.queryByText('Add Item')).not.toBeInTheDocument();
  });

  it('creates a new item', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen onSaved={onSaved} onClose={onClose} />);

    mockCreateItem.mockResolvedValue({ id: 'new-1' });
    await user.type(nameInput(), 'New Drill');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(mockCreateItem).toHaveBeenCalledTimes(1));
    expect(mockCreateItem.mock.calls[0]?.[0]).toMatchObject({ name: 'New Drill' });
    expect(mockToastSuccess).toHaveBeenCalledWith('Item created');
    // The new id goes back so the list can offer to print its label.
    expect(onSaved).toHaveBeenCalledWith(['new-1']);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('edits an existing item', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen editItem={makeItem()} />);

    expect(screen.getByText('Edit Item')).toBeInTheDocument();
    expect(nameInput()).toHaveValue('Old Drill');

    await user.click(screen.getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
    expect(mockUpdateItem.mock.calls[0]?.[0]).toBe('it-1');
    expect(mockToastSuccess).toHaveBeenCalledWith('Item updated');
  });

  // The form has no Status control, but the backend requires an AVAILABLE
  // item to be in excellent/good/fair condition — so the last four options of
  // this form's own Condition dropdown produced a 400 naming a field that does
  // not appear anywhere on the screen, and no way to satisfy it.
  it('derives a quarantined status when an item is recorded damaged', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...ppeProps} isOpen editItem={makeItem({ category_id: 'cat-ppe', status: 'available' })} />);

    await user.selectOptions(screen.getByLabelText('Condition'), 'damaged');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
    expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({
      condition: 'damaged',
      status: 'in_maintenance',
    });
  });

  it('does not offer Retired as a condition — the backend rejects that pair through this path', () => {
    // The generic update_item PATCH rejects a status/condition pair of
    // retired outright (retiring is the dedicated Retire action's job
    // alone), so offering it here would deterministically 400 on save.
    render(<ItemFormModal {...ppeProps} isOpen editItem={makeItem({ category_id: 'cat-ppe', status: 'available' })} />);

    const options = within(screen.getByLabelText('Condition')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).not.toContain('Retired');
  });

  it('sends no status for a condition that is already legal', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...ppeProps} isOpen editItem={makeItem({ category_id: 'cat-ppe', status: 'available' })} />);

    await user.selectOptions(screen.getByLabelText('Condition'), 'fair');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
    expect(mockUpdateItem.mock.calls[0]?.[1]).not.toHaveProperty('status');
  });

  it('leaves the status of an assigned item alone when its condition is edited', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...ppeProps} isOpen editItem={makeItem({ category_id: 'cat-ppe', status: 'assigned' })} />);

    await user.selectOptions(screen.getByLabelText('Condition'), 'damaged');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
    // ASSIGNED + damaged is a legal pair. Overriding it here would pull a
    // member's issued gear out of service on an unrelated edit.
    expect(mockUpdateItem.mock.calls[0]?.[1]).not.toHaveProperty('status');
  });

  it('shows a failed save inside the dialog rather than as a toast', async () => {
    mockCreateItem.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen />);

    await user.type(nameInput(), 'X');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
    expect(mockToastError).not.toHaveBeenCalled();
  });

  // Owner decision 2026-11-01: the server refuses an implausible date pair.
  // The refusal names two fields in a collapsed section, so a toast alone left
  // the quartermaster hunting for them; it is shown beside the dates instead.
  it('shows a refused date pair beside the dates, and clears it on edit', async () => {
    mockUpdateItem.mockRejectedValue(createMockApiError('Warranty expiration cannot be before the purchase date'));
    const user = userEvent.setup();
    render(
      <ItemFormModal
        {...baseProps}
        isOpen
        editItem={makeItem({ purchase_date: '2024-05-01', warranty_expiration: '2024-01-01' })}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Update' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Warranty expiration cannot be before the purchase date');
    const warranty = screen.getByLabelText('Warranty Expiration');
    expect(warranty).toHaveAttribute('aria-invalid', 'true');
    expect(warranty).toHaveAccessibleDescription('Warranty expiration cannot be before the purchase date');
    expect(screen.getByLabelText('Purchase Date')).toHaveAttribute('aria-invalid', 'true');

    await user.clear(warranty);
    await user.type(warranty, '2026-05-01');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(warranty).not.toHaveAttribute('aria-invalid');
  });

  it('keeps an unrelated save error at the top of the dialog, not beside the dates', async () => {
    mockCreateItem.mockRejectedValue(createMockApiError('Serial number already in use'));
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen />);

    await user.type(nameInput(), 'X');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Serial number already in use');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(mockToastError).not.toHaveBeenCalled();
    // Financial stays collapsed: only a date refusal opens it.
    expect(screen.queryByLabelText('Warranty Expiration')).not.toBeInTheDocument();
  });

  // The Size control writes both size columns. It used to be a free-text box
  // over the legacy `size` alone, which meant it printed the stored code — a
  // quartermaster editing a variant-generated shirt read "l" where every other
  // screen says "L" — and left `standard_size` at its old value on save.
  describe('size picker', () => {
    // `vi.clearAllMocks()` in the parent `beforeEach` clears recorded calls but
    // not implementations, and an unconsumed `…Once` stays queued through it —
    // so a block that configures nothing runs on whatever its neighbour left
    // behind, and passes or fails on file order (CLAUDE.md pitfall #28).
    // `mockReset()` before each default is what makes these defaults hold.
    beforeEach(() => {
      mockGetVendors.mockReset();
      mockGetVendors.mockResolvedValue([]);
      mockCreateItem.mockReset();
      mockCreateItem.mockResolvedValue({});
      mockUpdateItem.mockReset();
      mockUpdateItem.mockResolvedValue({});
    });

    const sizeSelect = (): HTMLElement => screen.getByLabelText('Size');

    it('shows the readable label for a stored size code', () => {
      render(
        <ItemFormModal
          {...ppeProps}
          isOpen
          editItem={makeItem({ category_id: 'cat-ppe', standard_size: 'l', size: 'l' })}
        />
      );

      expect(sizeSelect()).toHaveValue('l');
      expect(screen.getByRole('option', { name: 'L', selected: true })).toBeInTheDocument();
    });

    it('offers the labels rather than the codes', () => {
      render(<ItemFormModal {...ppeProps} isOpen editItem={makeItem({ category_id: 'cat-ppe' })} />);

      expect(screen.getByRole('option', { name: 'One Size' })).toHaveValue('one_size');
      expect(screen.getByRole('option', { name: '3XL' })).toHaveValue('xxxl');
    });

    it('writes the chosen code to both size columns', async () => {
      const user = userEvent.setup();
      render(
        <ItemFormModal
          {...ppeProps}
          isOpen
          editItem={makeItem({ category_id: 'cat-ppe', standard_size: 'l', size: 'l' })}
        />
      );

      await user.selectOptions(sizeSelect(), 'xl');
      await user.click(screen.getByRole('button', { name: 'Update' }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ size: 'xl', standard_size: 'xl' });
    });

    // A boot width or a chest measurement is a size too, and the picker must
    // not be the reason one can no longer be recorded.
    it('keeps a free-text size in the custom box and clears the structured column', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...ppeProps} isOpen editItem={makeItem({ category_id: 'cat-ppe', size: '10.5 EE' })} />);

      expect(sizeSelect()).toHaveValue('__custom__');
      expect(screen.getByLabelText('Custom size')).toHaveValue('10.5 EE');

      await user.click(screen.getByRole('button', { name: 'Update' }));
      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ size: '10.5 EE', standard_size: null });
    });

    it('saves a newly typed custom size', async () => {
      const user = userEvent.setup();
      render(
        <ItemFormModal
          {...ppeProps}
          isOpen
          editItem={makeItem({ category_id: 'cat-ppe', standard_size: 'l', size: 'l' })}
        />
      );

      await user.selectOptions(sizeSelect(), '__custom__');
      await user.type(screen.getByLabelText('Custom size'), '42 Long');
      await user.click(screen.getByRole('button', { name: 'Update' }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ size: '42 Long', standard_size: null });
    });

    // The old free-text box stored whatever was typed, and the list endpoint's
    // size filter compares against the lowercase code — so "L" was never
    // reachable from the L filter until an edit normalized it.
    it('resolves a legacy free-text code onto its picker option', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...ppeProps} isOpen editItem={makeItem({ category_id: 'cat-ppe', size: 'L' })} />);

      expect(sizeSelect()).toHaveValue('l');

      await user.click(screen.getByRole('button', { name: 'Update' }));
      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ size: 'l', standard_size: 'l' });
    });

    // On an edit the backend dumps with `exclude_unset`, so an omitted key
    // means "leave this alone" and the cleared size would survive the save.
    it('sends an explicit clear when the size is deselected', async () => {
      const user = userEvent.setup();
      render(
        <ItemFormModal
          {...ppeProps}
          isOpen
          editItem={makeItem({ category_id: 'cat-ppe', standard_size: 'l', size: 'l' })}
        />
      );

      await user.selectOptions(sizeSelect(), '');
      await user.click(screen.getByRole('button', { name: 'Update' }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ size: null, standard_size: null });
    });

    // On a create a blank must be omitted rather than nulled, so `""` never
    // reaches a Pydantic validator.
    it('omits an unset size on create', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...ppeProps} isOpen />);

      await user.type(nameInput(), 'Turnout Coat');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      await waitFor(() => expect(mockCreateItem).toHaveBeenCalledTimes(1));
      // `undefined`, not `null`: axios serializes with JSON.stringify, which
      // drops the key, so nothing reaches the Pydantic validator as `""`.
      const payload = mockCreateItem.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload['standard_size']).toBeUndefined();
      expect(payload['size']).toBeUndefined();
    });
  });

  describe('also called', () => {
    const alsoCalled = (): HTMLElement => screen.getByLabelText('Also called');

    beforeEach(() => {
      mockCreateItem.mockReset();
      mockUpdateItem.mockReset();
      mockCreateItem.mockResolvedValue({});
      mockUpdateItem.mockResolvedValue({});
    });

    it('offers the field, with what it is for', () => {
      render(<ItemFormModal {...baseProps} isOpen />);

      expect(alsoCalled()).toHaveAccessibleDescription(/separated by commas/);
    });

    it('sends the names as a list on create', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen />);

      await user.type(nameInput(), 'Bag Valve Mask');
      await user.type(alsoCalled(), 'BVM, Ambu bag , ');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      await waitFor(() => expect(mockCreateItem).toHaveBeenCalledTimes(1));
      expect(mockCreateItem.mock.calls[0]?.[0]).toMatchObject({ also_called: ['BVM', 'Ambu bag'] });
    });

    it('omits it on create when left empty', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen />);

      await user.type(nameInput(), 'Bag Valve Mask');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      await waitFor(() => expect(mockCreateItem).toHaveBeenCalledTimes(1));
      const payload = mockCreateItem.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload['also_called']).toBeUndefined();
    });

    it('fills the box from the stored list when editing', () => {
      render(<ItemFormModal {...baseProps} isOpen editItem={makeItem({ also_called: ['BVM', 'Ambu bag'] })} />);

      expect(alsoCalled()).toHaveValue('BVM, Ambu bag');
    });

    it('sends an empty list when the box is emptied, so the clear persists', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen editItem={makeItem({ also_called: ['BVM'] })} />);

      await user.clear(alsoCalled());
      await user.click(screen.getByRole('button', { name: 'Update' }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ also_called: [] });
    });

    it('keeps the stored names when an edit does not touch them', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen editItem={makeItem({ also_called: ['BVM'] })} />);

      await user.click(screen.getByRole('button', { name: 'Update' }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ also_called: ['BVM'] });
    });
  });

  it('adds one item at a time at a shared station', () => {
    useAuthStore.setState({ user: { station: { id: 's1', name: 'Quartermaster', areas: ['inventory'] } } as never });
    try {
      render(<ItemFormModal {...baseProps} isOpen />);
      expect(nameInput()).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: /Generate Sizes & Styles/i })).not.toBeInTheDocument();
    } finally {
      useAuthStore.setState({ user: null });
    }
  });

  it('generates size variants when the toggle is enabled', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen />);

    await user.type(nameInput(), 'Dept Polo');
    await user.click(screen.getByRole('switch', { name: /Generate Sizes & Styles/i }));
    await user.click(screen.getByRole('button', { name: 'M' })); // size chip
    await user.click(screen.getByRole('button', { name: /Create 1 Item/ }));

    await waitFor(() => expect(mockCreateSizeVariants).toHaveBeenCalledTimes(1));
    expect(mockCreateSizeVariants.mock.calls[0]?.[0]).toMatchObject({
      base_name: 'Dept Polo',
      sizes: ['m'],
    });
    expect(mockToastSuccess).toHaveBeenCalledWith('Created 1 variant item');
    expect(mockCreateItem).not.toHaveBeenCalled();
  });

  describe('style axes', () => {
    // Per CLAUDE.md pitfall #28, this block states the implementations it
    // depends on rather than inheriting whatever the previous describe left:
    // clearAllMocks resets calls, not implementations, and an unconsumed
    // `...Once` from a failure-path test elsewhere in this file would
    // otherwise be handed to the first call made here.
    beforeEach(() => {
      mockCreateSizeVariants.mockReset();
      mockCreateSizeVariants.mockResolvedValue({ created_count: 1, items: [] });
      mockGetVendors.mockReset();
      mockGetVendors.mockResolvedValue([]);
      mockToastSuccess.mockReset();
    });

    /** Open the modal with variant generation on and a name filled in. */
    const openGenerator = async (user: ReturnType<typeof userEvent.setup>) => {
      render(<ItemFormModal {...baseProps} isOpen />);
      await user.type(nameInput(), 'Dept Polo');
      await user.click(screen.getByRole('switch', { name: /Generate Sizes & Styles/i }));
    };

    it('offers no tracking type for variants, which are always counted', async () => {
      // The server makes every variant a pool item whatever is sent, so
      // "Individual" chosen here was never what was created.
      const user = userEvent.setup();
      await openGenerator(user);

      expect(screen.queryByRole('combobox', { name: 'Tracking Type' })).not.toBeInTheDocument();
      expect(screen.getByText(/Each one is a pool item/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'M' }));
      await user.click(screen.getByRole('button', { name: /Create 1 Item/ }));

      await waitFor(() => expect(mockCreateSizeVariants).toHaveBeenCalledTimes(1));
      expect(mockCreateSizeVariants.mock.calls[0]?.[0]).toMatchObject({ sizes: ['m'], tracking_type: 'pool' });
    });

    it('says which variants were already in inventory', async () => {
      mockCreateSizeVariants.mockResolvedValue({ created_count: 1, skipped_count: 2, items: [] });
      const user = userEvent.setup();
      await openGenerator(user);
      await user.click(screen.getByRole('button', { name: 'M' }));
      await user.click(screen.getByRole('button', { name: /Create 1 Item/ }));

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith('Created 1 variant item. 2 already in inventory and left alone.')
      );
    });

    it('stays open and says so when every variant already exists', async () => {
      mockCreateSizeVariants.mockResolvedValue({ created_count: 0, skipped_count: 1, items: [] });
      const user = userEvent.setup();
      await openGenerator(user);
      await user.click(screen.getByRole('button', { name: 'M' }));
      await user.click(screen.getByRole('button', { name: /Create 1 Item/ }));

      expect(await screen.findByText(/Nothing to create/)).toBeInTheDocument();
      expect(mockToastSuccess).not.toHaveBeenCalled();
      expect(baseProps.onSaved).not.toHaveBeenCalled();
    });

    it('counts a color typed twice once, as the server does', async () => {
      const user = userEvent.setup();
      await openGenerator(user);
      await user.type(screen.getByLabelText(/Colors/), 'Navy, navy');
      await user.click(screen.getByRole('button', { name: 'M' }));

      expect(screen.getByRole('button', { name: /Create 1 Item/ })).toBeInTheDocument();
    });

    it('hides the fields variant generation cannot save, and keeps them for one item', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen />);
      await user.click(screen.getByRole('button', { name: /Financial/ }));

      const unsupported = [
        'Also called',
        'Description',
        'Current Value',
        'Purchase Date',
        'Vendor',
        'Warranty Expiration',
      ];
      for (const label of unsupported) expect(screen.getByLabelText(label)).toBeInTheDocument();

      await user.click(screen.getByRole('switch', { name: /Generate Sizes & Styles/i }));

      for (const label of unsupported) expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
      expect(screen.getByLabelText('Purchase Price')).toBeInTheDocument();
      expect(screen.getByLabelText('Replacement Cost')).toBeInTheDocument();
    });

    it('creates one item for one pick per axis', async () => {
      // The reported bug: a sleeve, a fit and a neckline describe ONE men's
      // long-sleeve polo. This read "Create 3 Items" before the axes existed.
      const user = userEvent.setup();
      await openGenerator(user);

      await user.click(screen.getByRole('button', { name: 'M' }));
      await user.click(screen.getByRole('button', { name: 'Long Sleeve' }));
      await user.click(screen.getByRole('button', { name: "Men's" }));
      await user.click(screen.getByRole('button', { name: 'Polo' }));

      await user.click(screen.getByRole('button', { name: /Create 1 Item/ }));

      await waitFor(() => expect(mockCreateSizeVariants).toHaveBeenCalledTimes(1));
      expect(mockCreateSizeVariants.mock.calls[0]?.[0]).toMatchObject({
        sizes: ['m'],
        styles: ['long_sleeve', 'mens', 'polo'],
      });
    });

    it('multiplies two picks within one axis', async () => {
      const user = userEvent.setup();
      await openGenerator(user);

      await user.click(screen.getByRole('button', { name: 'M' }));
      await user.click(screen.getByRole('button', { name: 'Long Sleeve' }));
      await user.click(screen.getByRole('button', { name: "Men's" }));
      await user.click(screen.getByRole('button', { name: "Women's" }));

      expect(screen.getByRole('button', { name: /Create 2 Items/ })).toBeInTheDocument();
    });

    it('treats a crew neck quarter zip as one garment', async () => {
      // The four-axis decision: closure is not a fifth neckline.
      const user = userEvent.setup();
      await openGenerator(user);

      await user.click(screen.getByRole('button', { name: 'M' }));
      await user.click(screen.getByRole('button', { name: 'Crew Neck' }));
      await user.click(screen.getByRole('button', { name: 'Quarter Zip' }));

      expect(screen.getByRole('button', { name: /Create 1 Item$/ })).toBeInTheDocument();
    });

    it('multiplies sizes, colors and axes together', async () => {
      const user = userEvent.setup();
      await openGenerator(user);

      await user.click(screen.getByRole('button', { name: 'M' }));
      await user.click(screen.getByRole('button', { name: 'L' }));
      await user.click(screen.getByRole('button', { name: 'Short Sleeve' }));
      await user.click(screen.getByRole('button', { name: 'Long Sleeve' }));
      await user.click(screen.getByRole('button', { name: 'Polo' }));
      await user.type(screen.getByLabelText('Colors'), 'Navy, White');

      // 2 sizes x 2 sleeves x 2 colors, and the neckline pick multiplies nothing.
      expect(screen.getByRole('button', { name: /Create 8 Items/ })).toBeInTheDocument();
    });

    it('puts each style chip under its own labelled axis row', async () => {
      const user = userEvent.setup();
      await openGenerator(user);

      for (const axis of ['Sleeve', 'Fit', 'Neckline', 'Closure']) {
        expect(screen.getByRole('group', { name: axis })).toBeInTheDocument();
      }
      // Membership, not mere presence: a chip in the wrong row would teach the
      // wrong rule about what multiplies.
      expect(
        within(screen.getByRole('group', { name: 'Fit' })).getByRole('button', { name: "Men's" })
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('group', { name: 'Closure' })).getByRole('button', { name: 'Quarter Zip' })
      ).toBeInTheDocument();
    });

    it('offers boot and waist sizes, and no Custom chip', async () => {
      // The flat letter list left a department stocking boots 8-13 or trousers
      // in waist 30-40 with no way to generate them, though the API always
      // accepted them. Custom produced an item named "... - Custom" with
      // nowhere to say what the custom size was.
      const user = userEvent.setup();
      await openGenerator(user);

      expect(
        within(screen.getByRole('group', { name: 'Boot / Glove' })).getByRole('button', { name: '10.5' })
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('group', { name: 'Waist' })).getByRole('button', { name: '34' })
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('group', { name: 'Garment' })).queryByRole('button', { name: 'Custom' })
      ).toBeNull();
    });

    it('exposes the generate control as a switch', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen />);

      const toggle = screen.getByRole('switch', { name: /Generate Sizes & Styles/i });
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-checked', 'true');
    });
  });

  describe('style on an existing item', () => {
    // Own defaults rather than inherited ones (CLAUDE.md pitfall #28): the
    // failure paths in this file queue `...Once` values that survive
    // vi.clearAllMocks().
    beforeEach(() => {
      mockUpdateItem.mockReset();
      mockUpdateItem.mockResolvedValue({});
      mockGetVendors.mockReset();
      mockGetVendors.mockResolvedValue([]);
    });

    // A garment category, so `has('style')` is true — the picker is scoped to
    // the item types that actually have a garment style.
    const uniformItem = (over: Partial<InventoryItem> = {}): InventoryItem => ({
      ...makeItem(),
      name: 'Dept Polo',
      category_id: 'cat-ppe',
      style: 'polo',
      style_attributes: ['long_sleeve', 'mens', 'polo'],
      ...over,
    });

    it('shows the stored style selected', async () => {
      render(<ItemFormModal {...ppeProps} isOpen editItem={uniformItem()} />);

      const fit = await screen.findByRole('group', { name: 'Fit' });
      expect(within(fit).getByRole('button', { name: "Men's" })).toHaveAttribute('aria-pressed', 'true');
      expect(within(fit).getByRole('button', { name: "Women's" })).toHaveAttribute('aria-pressed', 'false');
    });

    it('falls back to the single style column for a pre-axes row', async () => {
      render(
        <ItemFormModal {...ppeProps} isOpen editItem={uniformItem({ style_attributes: null, style: 'v_neck' })} />
      );

      const neckline = await screen.findByRole('group', { name: 'Neckline' });
      expect(within(neckline).getByRole('button', { name: 'V-Neck' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('replaces rather than adds within one axis', async () => {
      // Two fits on one garment is not a garment, and the backend 422s on it.
      const user = userEvent.setup();
      render(<ItemFormModal {...ppeProps} isOpen editItem={uniformItem()} />);

      const fit = await screen.findByRole('group', { name: 'Fit' });
      await user.click(within(fit).getByRole('button', { name: "Women's" }));

      expect(within(fit).getByRole('button', { name: "Women's" })).toHaveAttribute('aria-pressed', 'true');
      expect(within(fit).getByRole('button', { name: "Men's" })).toHaveAttribute('aria-pressed', 'false');
    });

    it('sends an explicit null when every chip is cleared', async () => {
      // An omitted key reads as "leave this alone" against exclude_unset, so
      // the clear would be lost behind a success toast.
      const user = userEvent.setup();
      render(<ItemFormModal {...ppeProps} isOpen editItem={uniformItem({ style_attributes: ['polo'] })} />);

      const neckline = await screen.findByRole('group', { name: 'Neckline' });
      await user.click(within(neckline).getByRole('button', { name: 'Polo' }));
      await user.click(screen.getByRole('button', { name: /Save|Update/i }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ style_attributes: null });
    });
  });

  it('creates a pool item with the quantity box emptied as none on hand', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen />);
    await user.type(nameInput(), 'Gloves');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Tracking Type' }), 'pool');
    await user.clear(screen.getByRole('spinbutton', { name: 'Quantity' }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(mockCreateItem).toHaveBeenCalledWith(expect.objectContaining({ quantity: 0 })));
  });

  it('offers and saves manufacturer and model number', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...ppeProps} isOpen editItem={makeItem({ category_id: 'cat-ppe', manufacturer: 'MSA' })} />);

    const maker = screen.getByRole('textbox', { name: 'Manufacturer' });
    expect(maker).toHaveValue('MSA');
    await user.clear(maker);
    await user.type(screen.getByRole('textbox', { name: 'Model #' }), 'G1');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
    expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ manufacturer: null, model_number: 'G1' });
  });

  it('offers the serial number and interval a category requires whatever its type', () => {
    // A uniform category has neither field of its own; the server refused the
    // item for a field the form did not show.
    const uniform = {
      ...ppeCategory,
      id: 'cat-uni',
      item_type: 'uniform' as const,
      requires_serial_number: true,
      requires_maintenance: true,
    };
    render(
      <ItemFormModal {...baseProps} categories={[uniform]} isOpen editItem={makeItem({ category_id: 'cat-uni' })} />
    );

    expect(screen.getByRole('textbox', { name: 'Serial #' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Inspection Interval (days)' })).toBeInTheDocument();
  });

  it('keeps showing the linked vendor when the vendor list does not load', async () => {
    mockGetVendors.mockRejectedValue(new Error('Network Error'));
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen editItem={makeItem({ vendor_id: 'v-9', vendor_name: 'Galls' })} />);
    await user.click(screen.getByRole('button', { name: /Financial/ }));

    expect(await screen.findByLabelText('Vendor')).toHaveDisplayValue('Galls');
  });

  it('lists a shelf whose room comes from the rack it is in', async () => {
    const area = (id: string, over: Partial<StorageAreaResponse>): StorageAreaResponse =>
      ({ id, name: id, parent_id: null, location_id: null, ...over }) as StorageAreaResponse;
    render(
      <ItemFormModal
        {...baseProps}
        locations={[
          { id: 'room-1', organization_id: 'org-1', name: 'Supply', is_active: true, created_at: '', updated_at: '' },
        ]}
        storageAreas={[
          area('Rack', { location_id: 'room-1' }),
          area('Shelf', { parent_id: 'Rack' }),
          area('Other', { location_id: 'room-2' }),
        ]}
        isOpen
        editItem={makeItem({ location_id: 'room-1', storage_area_id: 'Shelf' })}
      />
    );

    const select = await screen.findByLabelText('Storage Area');
    expect(select).toHaveValue('Shelf');
    expect(within(select).queryByRole('option', { name: /Other/ })).not.toBeInTheDocument();
  });

  it('links a new item to the picked vendor', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    render(<ItemFormModal {...baseProps} isOpen />);

    await user.type(nameInput(), 'Bunker Coat');
    await user.click(screen.getByRole('button', { name: /Financial/ }));
    await user.selectOptions(await screen.findByLabelText('Vendor'), 'v-1');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(mockCreateItem).toHaveBeenCalledTimes(1));
    expect(mockCreateItem.mock.calls[0]?.[0]).toMatchObject({ vendor_id: 'v-1' });
  });

  it('offers the free-text name only while no vendor is linked', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    render(<ItemFormModal {...baseProps} isOpen />);

    await user.click(screen.getByRole('button', { name: /Financial/ }));
    expect(await screen.findByLabelText('Vendor name (not on file)')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Vendor'), 'v-1');
    expect(screen.queryByLabelText('Vendor name (not on file)')).not.toBeInTheDocument();
  });

  // The vendor fields were the only two carrying this fix; everything else in
  // the same payload still omitted a cleared box, so the old value survived.
  it('sends an explicit null for every field an edit clears', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([]);
    render(
      <ItemFormModal
        {...baseProps}
        isOpen
        editItem={makeItem({ serial_number: 'SN-1', description: 'old text', notes: 'old notes' })}
      />
    );

    // Fields in this modal have no associated label, so they are found by the
    // value the edit seeded them with.
    await user.clear(screen.getByDisplayValue('SN-1'));
    await user.clear(screen.getByDisplayValue('old text'));
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
    expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({
      serial_number: null,
      description: null,
    });
  });

  // `|| undefined` stays correct on create — a blank must be omitted so `""`
  // never reaches a Pydantic validator.
  it('omits a blank field on create rather than sending null', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([]);
    render(<ItemFormModal {...baseProps} isOpen />);

    await user.type(nameInput(), 'Helmet');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(mockCreateItem).toHaveBeenCalledTimes(1));
    const payload = mockCreateItem.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.serial_number).toBeUndefined();
    expect(payload.description).toBeUndefined();
  });

  // Three fields are deliberately left out of the null treatment because the
  // backend raises on them, not because the column rejects a null.
  it('leaves condition, quantity and tracking type omitted on an edit', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([]);
    render(<ItemFormModal {...baseProps} isOpen editItem={makeItem()} />);

    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
    const payload = mockUpdateItem.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.condition).not.toBeNull();
    expect(payload.quantity).not.toBeNull();
    expect(payload.tracking_type).not.toBeNull();
  });

  // MSUP-15: for a lot-stocked item `quantity` is a mirror no lot backs, so the
  // form shows the lot total read-only and never writes the column.
  describe('a lot-stocked pool item', () => {
    const lotItem = () =>
      makeItem({ name: 'Nitrile Gloves', tracking_type: 'pool', quantity: 3, is_lot_stocked: true, lot_stock: 40 });

    it('shows the lot total instead of a Quantity input', () => {
      render(<ItemFormModal {...baseProps} isOpen editItem={lotItem()} />);

      expect(screen.queryByRole('spinbutton', { name: 'Quantity' })).not.toBeInTheDocument();
      expect(screen.getByText(/40 from stock lots/)).toBeInTheDocument();
    });

    it('omits quantity from the update payload', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen editItem={lotItem()} />);

      await user.click(screen.getByRole('button', { name: 'Update' }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      const payload = mockUpdateItem.mock.calls[0]?.[1] as Record<string, unknown>;
      // undefined is dropped by JSON serialization, so the key never leaves the browser.
      expect(payload.quantity).toBeUndefined();
    });

    it('still edits quantity for a pool item with no lots', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen editItem={makeItem({ tracking_type: 'pool', quantity: 3 })} />);

      const qty = screen.getByRole('spinbutton', { name: 'Quantity' });
      await user.clear(qty);
      await user.type(qty, '7');
      await user.click(screen.getByRole('button', { name: 'Update' }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ quantity: 7, expected_quantity: 3 });
    });

    it('leaves out a count nobody changed, which would undo an issue made meanwhile', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen editItem={makeItem({ tracking_type: 'pool', quantity: 3 })} />);

      await user.type(nameInput(), ' Mk2');
      await user.click(screen.getByRole('button', { name: 'Update' }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      const payload = mockUpdateItem.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(payload.quantity).toBeUndefined();
      expect(payload.expected_quantity).toBeUndefined();
    });
  });

  // W40-7: a group made on the Variant Groups page could never be filled,
  // because no screen set variant_group_id.
  describe('variant group picker', () => {
    const group = (id: string, name: string, active = true) => ({
      id,
      organization_id: 'org-1',
      name,
      active,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });

    beforeEach(() => {
      mockGetVariantGroups.mockReset();
      mockGetVariantGroups.mockResolvedValue([group('vg-1', 'Station T-Shirt'), group('vg-old', 'Old Polo', false)]);
    });

    it('puts a new item in the picked group', async () => {
      const user = userEvent.setup();
      mockCreateItem.mockResolvedValue({ id: 'new-1' });
      render(<ItemFormModal {...baseProps} isOpen />);

      await user.type(nameInput(), 'Station T-Shirt — L');
      const picker = screen.getByRole('combobox', { name: 'Variant Group' });
      await screen.findByRole('option', { name: 'Station T-Shirt' });
      expect(within(picker).queryByRole('option', { name: /Old Polo/ })).not.toBeInTheDocument();
      await user.selectOptions(picker, 'vg-1');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      await waitFor(() => expect(mockCreateItem).toHaveBeenCalledTimes(1));
      expect(mockCreateItem.mock.calls[0]?.[0]).toMatchObject({ variant_group_id: 'vg-1' });
      expect(mockGetVariantGroups).toHaveBeenCalledWith(false);
    });

    it('omits the group on create when none is picked', async () => {
      const user = userEvent.setup();
      mockCreateItem.mockResolvedValue({ id: 'new-1' });
      render(<ItemFormModal {...baseProps} isOpen />);

      await user.type(nameInput(), 'Loose item');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      await waitFor(() => expect(mockCreateItem).toHaveBeenCalledTimes(1));
      expect((mockCreateItem.mock.calls[0]?.[0] as Record<string, unknown>).variant_group_id).toBeUndefined();
    });

    it('shows an inactive current group and sends an explicit null when the edit removes it', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen editItem={makeItem({ variant_group_id: 'vg-old' })} />);

      const picker = screen.getByRole('combobox', { name: 'Variant Group' });
      await screen.findByRole('option', { name: 'Old Polo (inactive)' });
      expect(picker).toHaveValue('vg-old');
      await user.selectOptions(picker, '');
      await user.click(screen.getByRole('button', { name: 'Update' }));

      await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
      expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ variant_group_id: null });
    });
  });

  it('sends an explicit null when an edit unlinks the vendor', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    render(<ItemFormModal {...baseProps} isOpen editItem={makeItem({ vendor_id: 'v-1' })} />);

    await user.click(screen.getByRole('button', { name: /Financial/ }));
    await user.selectOptions(await screen.findByLabelText('Vendor'), '');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(1));
    expect(mockUpdateItem.mock.calls[0]?.[1]).toMatchObject({ vendor_id: null });
  });

  /**
   * The reported bug: filling in a uniform, clicking just outside the box, and
   * finding the dialog gone and every selection with it. The parent keeps this
   * modal mounted, so closing does not unmount it — the reset effect keyed on
   * `isOpen` re-seeds every field, and reopening gives a blank form with no
   * draft and no confirmation. `components/Modal.tsx` no longer closes on a
   * backdrop click at all; this pins that at the screen it was reported on.
   */
  describe('a click outside the box', () => {
    // Per CLAUDE.md pitfall #28: state the implementations this block depends
    // on rather than inheriting what a neighbouring describe left behind.
    beforeEach(() => {
      mockGetVendors.mockReset();
      mockGetVendors.mockResolvedValue([]);
      mockCreateItem.mockReset();
      mockCreateItem.mockResolvedValue({});
      mockCreateSizeVariants.mockReset();
      mockCreateSizeVariants.mockResolvedValue({ created_count: 1, items: [] });
    });

    it('keeps the dialog open and every size and style selection intact', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      render(<ItemFormModal {...baseProps} onClose={onClose} isOpen />);

      await user.type(nameInput(), 'Dept Polo');
      await user.click(screen.getByRole('switch', { name: /Generate Sizes & Styles/i }));
      await user.click(screen.getByRole('button', { name: 'M' }));
      await user.click(screen.getByRole('button', { name: 'Long Sleeve' }));

      await user.click(screen.getByTestId('modal-backdrop'));

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByText('Add Item')).toBeInTheDocument();
      expect(nameInput()).toHaveValue('Dept Polo');
      // The submit label counts the pending combinations, so it going stale
      // would be the same loss wearing different clothes.
      expect(screen.getByRole('button', { name: /Create 1 Item/ })).toBeInTheDocument();
    });

    it('still closes on the Cancel button, once the member confirms the discard', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      render(<ItemFormModal {...baseProps} onClose={onClose} isOpen />);

      await user.type(nameInput(), 'Dept Polo');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      // A typed name is unsaved work, so Cancel asks first (owner decision 2026-11-06).
      await user.click(await screen.findByRole('button', { name: 'Discard changes' }));

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('marks the fields a category requires, as the server does', async () => {
    const strictCategory = { ...ppeCategory, requires_serial_number: true, requires_maintenance: true };
    render(
      <ItemFormModal
        {...baseProps}
        categories={[strictCategory]}
        isOpen
        editItem={makeItem({ category_id: 'cat-ppe' })}
      />
    );

    const serial = await screen.findByLabelText('Serial # *');
    expect(serial).toBeRequired();
    expect(screen.getByLabelText('Inspection Interval (days) *')).toBeRequired();
  });

  it('leaves them optional for a category that does not require them', async () => {
    render(<ItemFormModal {...ppeProps} isOpen editItem={makeItem({ category_id: 'cat-ppe' })} />);

    expect(await screen.findByLabelText('Serial #')).not.toBeRequired();
    expect(screen.getByLabelText('Inspection Interval (days)')).not.toBeRequired();
  });

  describe('refusing a save with a problem on its field', () => {
    beforeEach(() => {
      mockCreateItem.mockReset();
      mockCreateItem.mockResolvedValue({ id: 'new-1' });
      mockUpdateItem.mockReset();
      mockUpdateItem.mockResolvedValue({});
      mockCreateSizeVariants.mockReset();
      mockCreateSizeVariants.mockResolvedValue({ created_count: 1, items: [] });
      mockGetVendors.mockReset();
      mockGetVendors.mockResolvedValue([]);
      mockToastError.mockReset();
    });

    it('names a missing name under its field and sends nothing', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen />);

      await user.click(screen.getByRole('button', { name: 'Create' }));

      const name = screen.getByRole('textbox', { name: 'Name' });
      expect(name).toHaveAttribute('aria-invalid', 'true');
      expect(name).toHaveAccessibleDescription('Enter a name for the item.');
      expect(name).toHaveFocus();
      expect(mockCreateItem).not.toHaveBeenCalled();
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it('names a variant run with no size under the sizes and focuses them', async () => {
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen />);

      await user.type(nameInput(), 'Dept Polo');
      await user.click(screen.getByRole('switch', { name: /Generate Sizes & Styles/i }));
      await user.click(screen.getByRole('button', { name: 'Create Items' }));

      const sizes = screen.getByRole('group', { name: 'Sizes' });
      expect(sizes).toHaveAccessibleDescription('Select at least one size.');
      expect(sizes).toHaveFocus();
      expect(mockCreateSizeVariants).not.toHaveBeenCalled();
      expect(mockToastError).not.toHaveBeenCalled();

      // Picking a size answers it.
      await user.click(screen.getByRole('button', { name: 'M' }));
      expect(screen.queryByText('Select at least one size.')).not.toBeInTheDocument();
    });

    it('names the serial number and interval a category requires, as the server would', async () => {
      const strictCategory = { ...ppeCategory, requires_serial_number: true, requires_maintenance: true };
      const user = userEvent.setup();
      render(
        <ItemFormModal
          {...baseProps}
          categories={[strictCategory]}
          isOpen
          editItem={makeItem({ category_id: 'cat-ppe' })}
        />
      );

      await user.click(screen.getByRole('button', { name: 'Update' }));

      const serial = await screen.findByRole('textbox', {
        name: 'Serial #',
        description: 'This category requires a serial number.',
      });
      await waitFor(() => expect(serial).toHaveFocus());
      expect(screen.getByRole('spinbutton', { name: 'Inspection Interval (days)' })).toHaveAccessibleDescription(
        'This category requires an inspection interval.'
      );
      // An edit saves the rest and leaves the two out, so their stored values
      // are kept (the owner's single-save rule of 2026-11-05).
      expect(mockUpdateItem).toHaveBeenCalledTimes(1);
      const sent = mockUpdateItem.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(sent).not.toHaveProperty('serial_number');
      expect(sent).not.toHaveProperty('inspection_interval_days');
      expect(sent).toHaveProperty('name');
    });

    it('puts a 422 on the field it names', async () => {
      mockCreateItem.mockRejectedValue({
        response: { status: 422, data: { detail: [{ field: 'barcode', message: 'Value is too long.' }] } },
      });
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen />);

      await user.type(nameInput(), 'Radio');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      expect(await screen.findByRole('textbox', { name: 'Barcode', description: 'Value is too long.' })).toHaveFocus();
    });

    it("puts the variant builder's base_name 422 on the Name field", async () => {
      mockCreateSizeVariants.mockRejectedValue({
        response: { status: 422, data: { detail: [{ field: 'base_name', message: 'Value is too long.' }] } },
      });
      const user = userEvent.setup();
      render(<ItemFormModal {...baseProps} isOpen />);

      await user.type(nameInput(), 'Dept Polo');
      await user.click(screen.getByRole('switch', { name: /Generate Sizes & Styles/i }));
      await user.click(screen.getByRole('button', { name: 'M' }));
      await user.click(screen.getByRole('button', { name: /Create 1 Item/ }));

      expect(await screen.findByRole('textbox', { name: 'Name', description: 'Value is too long.' })).toHaveFocus();
      expect(mockToastError).not.toHaveBeenCalled();
    });
  });
});

// W38-3: an item added under a consumable category opened as Individual, and
// the quartermaster had to switch it to Pool by hand every time.
describe("ItemFormModal tracking type follows a new item's category", () => {
  const consumables: InventoryCategory = {
    ...ppeCategory,
    id: 'cat-ems',
    name: 'EMS Supplies',
    item_type: 'consumable',
  };
  const medical: InventoryCategory = { ...ppeCategory, id: 'cat-med', name: 'Medications', item_type: 'medical' };
  const props = { ...baseProps, categories: [ppeCategory, consumables, medical] };
  const tracking = () => screen.getByRole('combobox', { name: 'Tracking Type' });
  const category = () => screen.getByRole('combobox', { name: 'Category' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetVendors.mockResolvedValue([]);
    mockGetVariantGroups.mockReset();
    mockGetVariantGroups.mockResolvedValue([]);
  });

  it('switches to Pool for a consumable or medical category, and back for others', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...props} isOpen />);

    expect(tracking()).toHaveValue('individual');
    await user.selectOptions(category(), 'cat-ems');
    expect(tracking()).toHaveValue('pool');
    await user.selectOptions(category(), 'cat-ppe');
    expect(tracking()).toHaveValue('individual');
    await user.selectOptions(category(), 'cat-med');
    expect(tracking()).toHaveValue('pool');
  });

  // Codex review on #4399: with no category the default was skipped, so an
  // item moved back to "-- Select --" kept the consumable category's Pool.
  it('goes back to Individual when the category is cleared', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...props} isOpen />);

    await user.selectOptions(category(), 'cat-ems');
    expect(tracking()).toHaveValue('pool');
    await user.selectOptions(category(), '');
    expect(tracking()).toHaveValue('individual');
  });

  it('leaves a tracking type the officer chose alone', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...props} isOpen />);

    await user.selectOptions(tracking(), 'pool');
    await user.selectOptions(category(), 'cat-ppe');
    expect(tracking()).toHaveValue('pool');
  });

  it('opens a new item under a consumable category as Pool, and closes it without asking', async () => {
    const onClose = vi.fn();
    render(<ItemFormModal {...props} isOpen onClose={onClose} defaults={{ category_id: 'cat-ems' }} />);

    expect(tracking()).toHaveValue('pool');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps a tracking type the page asked for', () => {
    render(<ItemFormModal {...props} isOpen defaults={{ category_id: 'cat-ems', tracking_type: 'individual' }} />);

    expect(tracking()).toHaveValue('individual');
  });

  it("never changes an existing item's tracking type", async () => {
    const user = userEvent.setup();
    render(
      <ItemFormModal {...props} isOpen editItem={makeItem({ category_id: 'cat-ppe', tracking_type: 'individual' })} />
    );

    await user.selectOptions(category(), 'cat-ems');
    expect(tracking()).toHaveValue('individual');
  });
});

describe('ItemFormModal server errors on their fields', () => {
  const tooLong = (field: string) => ({
    response: { status: 422, data: { detail: [{ field, message: 'Value is too long.' }] } },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateItem.mockReset();
    mockCreateItem.mockResolvedValue({ id: 'new-1' });
    mockUpdateItem.mockReset();
    mockUpdateItem.mockResolvedValue({});
    mockGetVendors.mockResolvedValue([]);
    mockGetVariantGroups.mockReset();
    mockGetVariantGroups.mockResolvedValue([]);
  });

  it('puts a refusal of a new item on its field, announced, and creates nothing', async () => {
    mockCreateItem.mockRejectedValueOnce(tooLong('barcode'));
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen onClose={onClose} />);
    await user.type(screen.getByLabelText(/^Name/), 'Halligan');
    await user.type(screen.getByLabelText('Barcode'), '0123456789');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    const barcode = screen.getByLabelText('Barcode');
    await waitFor(() => expect(barcode).toHaveAccessibleDescription('Value is too long.'));
    expect(barcode).toHaveAttribute('aria-invalid', 'true');
    expect(mockToastError).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('flags a missing name on the field rather than in a toast', async () => {
    const user = userEvent.setup();
    render(<ItemFormModal {...baseProps} isOpen />);
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(screen.getByLabelText(/^Name/)).toHaveAccessibleDescription('Enter a name for the item.');
    expect(mockCreateItem).not.toHaveBeenCalled();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('saves the rest of an edit, keeps the stored value of a refused field and tells the page on close', async () => {
    mockUpdateItem.mockRejectedValueOnce(tooLong('barcode'));
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <ItemFormModal
        {...baseProps}
        isOpen
        onSaved={onSaved}
        onClose={onClose}
        editItem={makeItem({ barcode: 'OLD-1', notes: 'Keep oiled' })}
      />
    );
    await user.type(screen.getByLabelText('Barcode'), '-EXTENDED');
    await user.clear(screen.getByLabelText('Notes'));
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateItem).toHaveBeenCalledTimes(2));
    const retry = mockUpdateItem.mock.calls[1]?.[1] as Record<string, unknown>;
    expect(retry).not.toHaveProperty('barcode');
    expect(retry).toMatchObject({ notes: null });
    expect(screen.getByLabelText('Barcode')).toHaveAccessibleDescription('Value is too long.');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Item saved, except barcode: Value is too long. Fix it and save again.'
    );
    expect(mockToastError).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Only the refused barcode is unsaved now, so closing still asks.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
