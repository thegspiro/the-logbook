import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockGetSummary = vi.fn();
const mockGetItems = vi.fn();
const mockGetCategories = vi.fn();
const mockGetExpiringStock = vi.fn();
const mockRetireItem = vi.fn();
const mockBulkRetireItems = vi.fn();
const mockGetItemLots = vi.fn();
const mockGetStorageOptions = vi.fn();
const mockGetItemPlacements = vi.fn();
const mockCheckPermission = vi.fn();
const mockGetRecalls = vi.fn();

vi.mock('../../../services/medicalSuppliesService', () => ({
  medicalSuppliesService: {
    getSummary: (...args: unknown[]) => mockGetSummary(...args) as unknown,
    getItems: (...args: unknown[]) => mockGetItems(...args) as unknown,
    getCategories: (...args: unknown[]) => mockGetCategories(...args) as unknown,
    getExpiringStock: (...args: unknown[]) => mockGetExpiringStock(...args) as unknown,
    retireItem: (...args: unknown[]) => mockRetireItem(...args) as unknown,
    bulkRetireItems: (...args: unknown[]) => mockBulkRetireItems(...args) as unknown,
    getItemLots: (...args: unknown[]) => mockGetItemLots(...args) as unknown,
    getStorageOptions: (...args: unknown[]) => mockGetStorageOptions(...args) as unknown,
    getItemPlacements: (...args: unknown[]) => mockGetItemPlacements(...args) as unknown,
    getRecalls: (...args: unknown[]) => mockGetRecalls(...args) as unknown,
  },
}));

// Both call forms, because both are used against this store: the page
// destructures (`useAuthStore()`), and useTimezone passes a selector
// (`useAuthStore((s) => s.user?.timezone)`). A mock that honours only the
// destructuring form hands the selector call the whole state object, which
// then reaches Intl as a timezone and throws.
const mockUser: { current: unknown } = { current: { timezone: 'America/New_York' } };
vi.mock('../../../stores/authStore', () => {
  const state = {
    get user() {
      return mockUser.current;
    },
    checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as boolean,
  };
  return {
    useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
  };
});

const mockIsModuleOn = vi.fn();
vi.mock('../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    enabledModules: null,
    isModuleOn: (key: string) => mockIsModuleOn(key) as boolean,
    isLoading: false,
  }),
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import MedicalSuppliesPage from './MedicalSuppliesPage';

const summary = {
  total_items: 12,
  expiring_soon: 3,
  expired: 1,
  low_stock: 2,
  expiring_within_days: 30,
};

/** One row of the Expiring tab: a shelf lot unless told otherwise. */
const expiringLot = (overrides: Record<string, unknown> = {}) => ({
  key: 'lot:lot-1',
  location: 'shelf',
  lot_id: 'lot-1',
  where: 'Supply Room › Cabinet B',
  organization_id: 'org-1',
  inventory_item_id: 'item-1',
  item_name: '4x4 Gauze',
  lot_number: 'LOT-77',
  expiration_date: '2026-09-01',
  days_until_expiration: 16,
  quantity: 24,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
  ...overrides,
});

const itemResponse = (name: string) => ({
  items: [{ id: `item-${name}`, name, quantity: 5 }],
  total: 1,
  skip: 0,
  limit: 200,
});

/**
 * The cancellation the page passes with every item read.
 *
 * Held as `unknown` rather than used inline: `expect.any()` is typed `any`,
 * and dropping that straight into an object literal is an unsafe assignment.
 */
const anyAbortSignal: unknown = expect.any(AbortSignal);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

const item = (overrides: Record<string, unknown> = {}) => ({
  id: 'item-1',
  name: '4x4 Gauze',
  quantity: 1,
  reorder_point: 5,
  ...overrides,
});

function assertOrganizationLowStockCount(count: number): void {
  // The tile's own button, not its caption: the Low stock tab carries the same words.
  expect(screen.getByRole('button', { name: /supplies at or below their reorder point/ })).toBeInTheDocument();
  expect(screen.getByText(String(count))).toBeInTheDocument();
  expect(screen.queryByText(/item\(s\) at or below their reorder point/i)).not.toBeInTheDocument();
}

describe('MedicalSuppliesPage', () => {
  it('replaces the workbench with a disabled state when the API reports the module off', async () => {
    mockGetSummary.mockRejectedValue({
      response: { status: 403, data: { detail: 'Module not enabled', code: 'LB-ORG-002' } },
    });
    renderWithRouter(<MedicalSuppliesPage />);
    expect(await screen.findByRole('heading', { name: 'Medical Supplies is not enabled' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Medical supply actions')).not.toBeInTheDocument();
  });

  beforeEach(() => {
    // mockReset, not just clearAllMocks: clearAllMocks wipes recorded calls
    // but leaves implementations and queued *Once values in place, so an
    // unconsumed rejection from a failure-path test would be handed to
    // whichever test called the mock next (CLAUDE.md pitfall #28).
    [
      mockCheckPermission,
      mockGetSummary,
      mockGetItems,
      mockGetCategories,
      mockGetExpiringStock,
      mockRetireItem,
      mockBulkRetireItems,
      mockGetItemLots,
      mockGetStorageOptions,
      mockGetItemPlacements,
      mockIsModuleOn,
      mockGetRecalls,
    ].forEach((mock) => mock.mockReset());
    mockGetRecalls.mockResolvedValue([]);
    mockCheckPermission.mockReturnValue(false);
    mockIsModuleOn.mockReturnValue(true);
    mockGetSummary.mockResolvedValue(summary);
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 200 });
    mockGetCategories.mockResolvedValue([]);
    mockGetExpiringStock.mockResolvedValue([expiringLot()]);
    mockRetireItem.mockResolvedValue(undefined);
    mockBulkRetireItems.mockResolvedValue({ retired: [], failed: [] });
    mockGetItemLots.mockResolvedValue([]);
    mockGetStorageOptions.mockResolvedValue({ rooms: [], areas: [] });
    mockGetItemPlacements.mockResolvedValue([]);
  });

  describe('usability fixes', () => {
    const lastItemsQuery = (): Record<string, unknown> => {
      const calls = mockGetItems.mock.calls as unknown[][];
      return (calls[calls.length - 1]?.[0] ?? {}) as Record<string, unknown>;
    };

    it('shows a dash, not 0, and no Low flag when a supply has no reorder point', async () => {
      // The API sends an unset reorder point as null, not as a missing key.
      mockGetItems.mockResolvedValue({
        items: [{ id: 'item-1', name: 'Trauma Shears', quantity: 0, reorder_point: null }],
        total: 1,
        skip: 0,
        limit: 200,
      });
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      const row = await screen.findByRole('row', { name: /Trauma Shears/ });
      expect(row).toHaveTextContent('—');
      expect(row).not.toHaveTextContent('Low');
    });

    it('names the size on an expiring lot', async () => {
      mockGetExpiringStock.mockResolvedValue([
        expiringLot({ item_name: 'Oxygen Mask, Non-Rebreather', item_size: 'Pediatric' }),
      ]);
      renderWithRouter(<MedicalSuppliesPage />);

      expect(await screen.findByText('Oxygen Mask, Non-Rebreather — Pediatric')).toBeInTheDocument();
    });

    it('lists the lots under recall on the Expiring tab', async () => {
      mockGetRecalls.mockResolvedValue([
        {
          id: 'r-1',
          inventory_item_id: 'item-1',
          item_name: '4x4 Gauze',
          lot_number: 'GZ-24117',
          reason: 'Sterility breach',
          recalled_at: '2026-10-20T12:00:00Z',
          units_on_shelf: 6,
          units_aboard: 3,
        },
      ]);
      renderWithRouter(<MedicalSuppliesPage />);

      const panel = await screen.findByRole('region', { name: 'Recalled lots' });
      expect(within(panel).getByRole('row', { name: /GZ-24117/ })).toHaveTextContent('6 shelf · 3 on trucks');
      // Read past the cache: a recall just recorded must show at once.
      expect(mockGetRecalls).toHaveBeenCalledWith(false, { bypassCache: true });
    });

    it('shows how many supplies wait on a count on the tab itself', async () => {
      mockGetSummary.mockResolvedValue({ ...summary, uncounted_on_apparatus: 3 });
      renderWithRouter(<MedicalSuppliesPage />);

      expect(await screen.findByRole('tab', { name: 'Not yet counted (3)' })).toBeInTheDocument();
    });

    it('widens the expiring window for the list and the tiles together', async () => {
      renderWithRouter(<MedicalSuppliesPage />);
      await screen.findByRole('button', { name: 'Show 3 lots expiring within 30 days' });
      mockGetSummary.mockResolvedValue({ ...summary, expiring_within_days: 90 });

      await userEvent.selectOptions(screen.getByLabelText('Look ahead'), '90');

      await waitFor(() => expect(mockGetExpiringStock).toHaveBeenLastCalledWith(90, undefined));
      expect(mockGetSummary).toHaveBeenLastCalledWith(90, undefined);
      expect(await screen.findByText('Expiring within 90 days')).toBeInTheDocument();
    });

    describe('the Not yet counted view', () => {
      const uncountedRow = item({
        name: 'Gauze',
        apparatus_uncounted: 2,
        apparatus_uncounted_places: [
          { template_item_id: 'ti-3', apparatus_id: 'app-3', where: 'Medic 3 › Main Compartment › Jump Bag' },
          { template_item_id: 'ti-4', apparatus_id: null, where: 'Any Ambulance › Jump Bag' },
        ],
        apparatus_places: ['Medic 1 › Jump Bag'],
      });

      beforeEach(() => {
        mockGetItems.mockResolvedValue({ items: [uncountedRow], total: 1, skip: 0, limit: 200 });
      });

      it('asks the server for the supplies with uncounted positions', async () => {
        renderWithRouter(<MedicalSuppliesPage />);

        await userEvent.click(await screen.findByRole('tab', { name: 'Not yet counted' }));

        await waitFor(() => expect(lastItemsQuery()).toMatchObject({ uncounted: true, skip: 0 }));
        expect(await screen.findByRole('region', { name: 'Supplies not yet counted' })).toBeInTheDocument();
        await userEvent.click(screen.getByRole('tab', { name: 'All supplies' }));
        await waitFor(() => expect(lastItemsQuery()['uncounted']).toBeUndefined());
      });

      it('names each uncounted position and links the truck that has one', async () => {
        mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.check_submit');
        renderWithRouter(<MedicalSuppliesPage />);
        await userEvent.click(await screen.findByRole('tab', { name: 'Not yet counted' }));

        const places = await screen.findByRole('list', { name: 'Uncounted positions for Gauze' });
        expect(places).toHaveTextContent('Medic 3 › Main Compartment › Jump Bag');
        expect(places).toHaveTextContent('Any Ambulance › Jump Bag');
        // Only those positions here, not every place that carries it.
        expect(screen.queryByText('Medic 1 › Jump Bag')).not.toBeInTheDocument();
        const links = within(places).getAllByRole('link', { name: /^Count Gauze at/ });
        // A checklist for an apparatus type has no single truck to open.
        expect(links).toHaveLength(1);
        expect(links[0]).toHaveAttribute('href', '/inventory/checklists/apparatus-inventory?apparatus=app-3');
      });

      it('offers no link without a grant the apparatus inventory admits', async () => {
        renderWithRouter(<MedicalSuppliesPage />);
        await userEvent.click(await screen.findByRole('tab', { name: 'Not yet counted' }));

        await screen.findByRole('list', { name: 'Uncounted positions for Gauze' });
        expect(screen.queryByRole('link', { name: /^Count Gauze/ })).not.toBeInTheDocument();
      });

      it('says everything is counted rather than that the catalog is empty', async () => {
        mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 200 });
        renderWithRouter(<MedicalSuppliesPage />);
        await userEvent.click(await screen.findByRole('tab', { name: 'Not yet counted' }));

        expect(await screen.findByText('Everything aboard has been counted')).toBeInTheDocument();
      });
    });

    it('opens the Low stock tab from its tile, and All supplies clears the filter', async () => {
      renderWithRouter(<MedicalSuppliesPage />);

      await userEvent.click(
        await screen.findByRole('button', { name: 'Show 2 supplies at or below their reorder point' })
      );
      await waitFor(() => expect(lastItemsQuery()).toMatchObject({ low_stock: true, skip: 0 }));
      expect(screen.getByRole('tab', { name: 'Low stock' })).toHaveAttribute('aria-selected', 'true');

      await userEvent.click(screen.getByRole('tab', { name: 'All supplies' }));
      await waitFor(() => expect(lastItemsQuery()['low_stock']).toBeUndefined());
      expect(screen.getByRole('tab', { name: 'All supplies' })).toHaveAttribute('aria-selected', 'true');
    });

    it('lists only the low supplies on the Low stock tab', async () => {
      mockGetItems.mockImplementation((filters: { low_stock?: boolean }) =>
        Promise.resolve({
          items: filters.low_stock ? [item({ name: 'Nasal Cannula', is_low_stock: true })] : [item()],
          total: 1,
          skip: 0,
          limit: 200,
        })
      );
      renderWithRouter(<MedicalSuppliesPage />);

      await userEvent.click(await screen.findByRole('tab', { name: 'Low stock' }));

      expect(await screen.findByText('Nasal Cannula')).toBeInTheDocument();
      expect(screen.queryByText('4x4 Gauze')).not.toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Low stock supplies' })).toBeInTheDocument();
    });

    it('opens on the Low stock tab when the link says ?tab=low', async () => {
      window.history.pushState({}, '', '/medical-supplies?tab=low');
      try {
        renderWithRouter(<MedicalSuppliesPage />);

        expect(await screen.findByRole('tab', { name: 'Low stock' })).toHaveAttribute('aria-selected', 'true');
        await waitFor(() => expect(lastItemsQuery()).toMatchObject({ low_stock: true, skip: 0 }));
      } finally {
        window.history.pushState({}, '', '/');
      }
    });

    it('opens on Expiring stock when ?tab= names no tab', async () => {
      window.history.pushState({}, '', '/medical-supplies?tab=bogus');
      try {
        renderWithRouter(<MedicalSuppliesPage />);

        expect(await screen.findByRole('tab', { name: 'Expiring stock' })).toHaveAttribute('aria-selected', 'true');
      } finally {
        window.history.pushState({}, '', '/');
      }
    });

    it('says nothing is low rather than that the catalog is empty', async () => {
      renderWithRouter(<MedicalSuppliesPage />);

      await userEvent.click(
        await screen.findByRole('button', { name: 'Show 2 supplies at or below their reorder point' })
      );

      expect(await screen.findByText('Nothing is low')).toBeInTheDocument();
    });

    it('opens the expiring list from the expired tile', async () => {
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      await userEvent.click(screen.getByRole('button', { name: 'Show 1 expired lots' }));

      expect(await screen.findByText('LOT-77')).toBeInTheDocument();
    });

    it("shows each supply's next expiry, coloured only when it needs action", async () => {
      mockGetItems.mockResolvedValue({
        items: [
          {
            id: 'item-1',
            name: 'Gauze Pads',
            quantity: 0,
            next_expiration_date: '2026-10-06',
            days_until_next_expiration: -10,
          },
          {
            id: 'item-2',
            name: 'Cannula',
            quantity: 3,
            next_expiration_date: '2027-12-01',
            days_until_next_expiration: 411,
          },
          { id: 'item-3', name: 'Shears', quantity: 2, next_expiration_date: null },
        ],
        total: 3,
        skip: 0,
        limit: 200,
      });
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      expect(await screen.findByRole('columnheader', { name: 'Next expiry' })).toBeInTheDocument();
      expect(screen.getByRole('cell', { name: /Expired 10d ago/ })).toHaveClass('text-red-700');
      expect(screen.getByRole('cell', { name: /411d left/ })).toHaveClass('text-theme-text-secondary');
      expect(screen.getByRole('row', { name: /Shears/ })).toHaveTextContent('—');
    });

    describe('links to the swap and restock pages in Inventory', () => {
      const truckRow = expiringLot({
        key: 'deployed:9',
        location: 'apparatus',
        lot_id: null,
        template_item_id: 'ti-1',
        apparatus_id: 'app-1',
        where: 'Medic 1 › Main Compartment › Jump Bag',
      });

      it('offers a truck row the apparatus inventory to a viewer who can open it', async () => {
        mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.check_submit');
        mockGetExpiringStock.mockResolvedValue([truckRow, expiringLot()]);
        renderWithRouter(<MedicalSuppliesPage />);

        const link = await screen.findByRole('link', { name: 'Swap or restock 4x4 Gauze on the apparatus' });
        expect(link).toHaveAttribute('href', '/inventory/checklists/apparatus-inventory?apparatus=app-1');
        // The shelf row has no truck to open.
        expect(screen.getAllByRole('link', { name: /Swap or restock/ })).toHaveLength(1);
      });

      it('offers nothing without a grant the apparatus inventory admits', async () => {
        mockGetExpiringStock.mockResolvedValue([truckRow]);
        renderWithRouter(<MedicalSuppliesPage />);

        await screen.findByRole('row', { name: /Jump Bag/ });
        expect(screen.queryByRole('link', { name: /Swap or restock/ })).not.toBeInTheDocument();
      });

      it('offers nothing for a checklist written for an apparatus type', async () => {
        mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.check_submit');
        mockGetExpiringStock.mockResolvedValue([
          { ...truckRow, apparatus_id: null, where: 'Any Ambulance › Jump Bag' },
        ]);
        renderWithRouter(<MedicalSuppliesPage />);

        await screen.findByRole('row', { name: /Any Ambulance/ });
        expect(screen.queryByRole('link', { name: /Swap or restock/ })).not.toBeInTheDocument();
      });

      it('links the restock worklist for a viewer of it', async () => {
        mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.check_view');
        renderWithRouter(<MedicalSuppliesPage />);

        expect(await screen.findByRole('link', { name: 'Restock worklist' })).toHaveAttribute(
          'href',
          '/inventory/admin/checklists/supply'
        );
      });

      it('hides both when the Inventory module is off', async () => {
        mockCheckPermission.mockReturnValue(true);
        mockIsModuleOn.mockImplementation((key: unknown) => key !== 'inventory');
        mockGetExpiringStock.mockResolvedValue([truckRow]);
        renderWithRouter(<MedicalSuppliesPage />);

        await screen.findByRole('row', { name: /Jump Bag/ });
        expect(screen.queryByRole('link', { name: 'Restock worklist' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /Swap or restock/ })).not.toBeInTheDocument();
      });

      it('hides the worklist from a crew member who cannot open it', async () => {
        mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.check_submit');
        renderWithRouter(<MedicalSuppliesPage />);

        await screen.findByRole('heading', { name: /Medical Supplies/i });
        expect(screen.queryByRole('link', { name: 'Restock worklist' })).not.toBeInTheDocument();
      });
    });

    it('offers the lot lookup on the Expiring tab', async () => {
      renderWithRouter(<MedicalSuppliesPage />);

      expect(await screen.findByRole('region', { name: 'Lot lookup' })).toBeInTheDocument();
      expect(screen.getByLabelText('Find a lot')).toBeInTheDocument();
    });

    it('says where the soonest-expiring units are, on a truck or on the shelf', async () => {
      mockGetItems.mockResolvedValue({
        items: [
          {
            id: 'item-1',
            name: 'Gauze Pads',
            quantity: 4,
            next_expiration_date: '2026-11-02',
            days_until_next_expiration: 16,
            next_expiration_location: 'apparatus',
            next_expiration_where: 'Medic 1 › Main Compartment › Jump Bag',
          },
          {
            id: 'item-2',
            name: 'Cannula',
            quantity: 3,
            next_expiration_date: '2027-01-15',
            days_until_next_expiration: 90,
            next_expiration_location: 'shelf',
            next_expiration_where: null,
          },
        ],
        total: 2,
        skip: 0,
        limit: 200,
      });
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      const gauze = await screen.findByRole('cell', { name: /16d left/ });
      expect(gauze).toHaveTextContent('Medic 1 › Main Compartment › Jump Bag');
      expect(within(gauze).getByLabelText('On an apparatus')).toBeInTheDocument();
      const cannula = screen.getByRole('cell', { name: /90d left/ });
      expect(cannula).toHaveTextContent('In storage');
      expect(within(cannula).getByLabelText('In storage')).toBeInTheDocument();
    });

    it('marks the views up as tabs and moves between them with the arrow keys', async () => {
      renderWithRouter(<MedicalSuppliesPage />);

      const expiringTab = await screen.findByRole('tab', { name: 'Expiring stock' });
      const stockTab = screen.getByRole('tab', { name: 'All supplies' });
      expect(screen.getByRole('tablist', { name: 'Medical supply views' })).toBeInTheDocument();
      expect(expiringTab).toHaveAttribute('aria-selected', 'true');
      expect(stockTab).toHaveAttribute('tabindex', '-1');
      expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', expiringTab.id);

      expiringTab.focus();
      await userEvent.keyboard('{ArrowRight}');

      expect(stockTab).toHaveAttribute('aria-selected', 'true');
      expect(stockTab).toHaveFocus();
      expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', stockTab.id);

      await userEvent.keyboard('{Home}');
      expect(expiringTab).toHaveAttribute('aria-selected', 'true');
      expect(expiringTab).toHaveFocus();
    });

    it('shows where each supply is kept and the apparatus places the checklist names', async () => {
      mockGetItems.mockResolvedValue({
        items: [
          {
            id: 'item-1',
            name: 'Gauze Pads',
            quantity: 3,
            storage_path: 'Supply Room › Medical Cabinet',
            // Filed automatically from this same text: not repeated as a note.
            storage_location: 'medical  cabinet',
            apparatus_count: 2,
            apparatus_places: ['Medic 1 › Main Compartment › Jump Bag', 'Medic 1 › Rear Cabinet', 'Medic 2 › Jump Bag'],
          },
          {
            id: 'item-2',
            name: 'Shears',
            quantity: 1,
            storage_path: null,
            storage_location: 'Top drawer',
            apparatus_count: 0,
            apparatus_places: [],
          },
        ],
        total: 2,
        skip: 0,
        limit: 200,
      });
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      const gauze = await screen.findByRole('row', { name: /Gauze Pads/ });
      expect(gauze).toHaveTextContent('Supply Room › Medical Cabinet');
      expect(gauze).not.toHaveTextContent(/medical {2}cabinet/i);
      const shears = screen.getByRole('row', { name: /Shears/ });
      expect(shears).toHaveTextContent('Top drawer');
      expect(within(shears).queryByRole('list', { name: /Apparatus carrying/ })).not.toBeInTheDocument();

      // The first two places read as the checklist names them; the rest open the dialog.
      const places = within(gauze).getByRole('list', { name: 'Apparatus carrying Gauze Pads' });
      expect(within(places).getByText('Medic 1 › Main Compartment › Jump Bag')).toBeInTheDocument();
      expect(within(places).getByText('Medic 1 › Rear Cabinet')).toBeInTheDocument();
      expect(within(places).queryByText('Medic 2 › Jump Bag')).not.toBeInTheDocument();
      await userEvent.click(within(places).getByRole('button', { name: '1 more apparatus places for Gauze Pads' }));
      expect(await screen.findByRole('dialog', { name: 'Lots — Gauze Pads' })).toBeInTheDocument();
      expect(mockGetItemPlacements).toHaveBeenCalledWith('item-1');
    });

    it('filters by a room or a storage area', async () => {
      mockGetStorageOptions.mockResolvedValue({
        rooms: [{ id: 'room-1', name: 'Supply Room' }],
        areas: [
          { id: 'area-1', name: 'Cabinet B', location_id: 'room-1', location_name: 'Supply Room', path: 'Cabinet B' },
        ],
      });
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      const filter = await screen.findByRole('combobox', { name: 'Filter by storage location' });
      await userEvent.selectOptions(filter, 'area:area-1');
      await waitFor(() => expect(lastItemsQuery()).toMatchObject({ storage_area_id: 'area-1', skip: 0 }));
      expect(lastItemsQuery()['location_id']).toBeUndefined();

      await userEvent.selectOptions(filter, 'room:room-1');
      await waitFor(() => expect(lastItemsQuery()).toMatchObject({ location_id: 'room-1' }));
      expect(lastItemsQuery()['storage_area_id']).toBeUndefined();
    });

    it('hides the location filter when no storage is set up', async () => {
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
      await screen.findByRole('combobox', { name: 'Filter by category' });

      expect(screen.queryByRole('combobox', { name: 'Filter by storage location' })).not.toBeInTheDocument();
    });

    it('lists truck stock in the expiring list, named as the checklist names it', async () => {
      mockGetExpiringStock.mockResolvedValue([
        expiringLot(),
        expiringLot({
          key: 'deployed:d-1',
          location: 'apparatus',
          lot_id: null,
          template_item_id: 'ti-1',
          where: 'Medic 1 › Main Compartment › Jump Bag',
          lot_number: 'TRK-9',
          quantity: 3,
          days_until_expiration: -2,
        }),
      ]);
      renderWithRouter(<MedicalSuppliesPage />);

      const truckRow = await screen.findByRole('row', { name: /TRK-9/ });
      expect(truckRow).toHaveTextContent('Medic 1 › Main Compartment › Jump Bag');
      expect(within(truckRow).getByLabelText('On an apparatus')).toBeInTheDocument();
      expect(truckRow).toHaveTextContent('Expired 2d ago');
      const shelfRow = screen.getByRole('row', { name: /LOT-77/ });
      expect(shelfRow).toHaveTextContent('Supply Room › Cabinet B');
      expect(within(shelfRow).getByLabelText('In storage')).toBeInTheDocument();
    });

    it('counts truck stock in the expiry tiles and says how they split', async () => {
      mockGetSummary.mockResolvedValue({
        ...summary,
        expiring_soon: 1,
        expired: 0,
        expiring_soon_on_apparatus: 2,
        expired_on_apparatus: 1,
      });
      renderWithRouter(<MedicalSuppliesPage />);

      const expiring = await screen.findByRole('button', { name: 'Show 3 lots expiring within 30 days' });
      expect(expiring).toHaveTextContent('1 shelf · 2 on trucks');
      const expired = screen.getByRole('button', { name: 'Show 1 expired lots' });
      expect(expired).toHaveTextContent('0 shelf · 1 on trucks');
    });

    it('shows truck stock under the shelf count and takes Low from the server', async () => {
      mockGetItems.mockResolvedValue({
        items: [
          {
            id: 'item-1',
            name: 'Gauze Pads',
            quantity: 2,
            reorder_point: 15,
            apparatus_stock: 12,
            apparatus_uncounted: 1,
            is_low_stock: true,
          },
          {
            // 1 on the shelf against a floor of 5, but the trucks carry 8:
            // on the department-wide total it is not low.
            id: 'item-2',
            name: 'Cannula',
            quantity: 1,
            reorder_point: 5,
            apparatus_stock: 8,
            apparatus_uncounted: 0,
            is_low_stock: false,
          },
        ],
        total: 2,
        skip: 0,
        limit: 200,
      });
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      const gauze = await screen.findByRole('row', { name: /Gauze Pads/ });
      expect(gauze).toHaveTextContent('+12 on trucks (1 uncounted position)');
      expect(gauze).toHaveTextContent('Low');
      const cannula = screen.getByRole('row', { name: /Cannula/ });
      expect(cannula).toHaveTextContent('+8 on trucks');
      expect(cannula).not.toHaveTextContent('Low');
    });

    it('counts a supply kept on apparatus only by what the trucks carry, with no shelf place', async () => {
      mockGetItems.mockResolvedValue({
        items: [
          {
            id: 'item-lucas',
            name: 'LUCAS device',
            // A stale shelf count from before it was marked: never shown.
            quantity: 5,
            reorder_point: 2,
            apparatus_only: true,
            apparatus_stock: 2,
            apparatus_uncounted: 0,
            apparatus_count: 2,
            apparatus_places: ['Medic 1 › Rear Cabinet', 'Medic 2 › Rear Cabinet'],
            storage_path: 'Supply Room › Cabinet B',
            is_low_stock: true,
          },
        ],
        total: 1,
        skip: 0,
        limit: 200,
      });
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      const row = await screen.findByRole('row', { name: /LUCAS device/ });
      expect(within(row).getByRole('cell', { name: /on 2 apparatus/ })).toHaveTextContent(/^2\s*Low/);
      expect(row).not.toHaveTextContent('on trucks');
      expect(row).not.toHaveTextContent('Supply Room › Cabinet B');
      expect(row).toHaveTextContent('Medic 1 › Rear Cabinet');
      expect(within(row).getByRole('button', { name: 'Where LUCAS device is carried' })).toBeInTheDocument();
    });

    it("offers a supply's lots to a member who can only view", async () => {
      mockGetItems.mockResolvedValue({
        items: [{ id: 'item-1', name: 'Oxygen Mask', size: 'Adult', quantity: 4 }],
        total: 1,
        skip: 0,
        limit: 200,
      });
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      await userEvent.click(await screen.findByRole('button', { name: 'Lots for Oxygen Mask — Adult' }));

      expect(await screen.findByRole('dialog', { name: 'Lots — Oxygen Mask — Adult' })).toBeInTheDocument();
      expect(mockGetItemLots).toHaveBeenCalledWith('item-1');
      expect(screen.queryByRole('button', { name: 'Edit Oxygen Mask' })).not.toBeInTheDocument();
    });
  });

  /**
   * The overview is five counters and every one of them renders. A response
   * that is valid JSON but not this shape — a captive portal answering 200, an
   * endpoint mid-rename — used to mark the section loaded and draw five zeros
   * under an "Expiring within undefinedd" heading: a plausible all-clear over
   * stock nobody had counted, which is the one wrong answer this screen must
   * not give.
   *
   * Asserted through what the officer sees, not through the guard's internals,
   * so the test survives a rewrite of how the shape is checked.
   *
   * The stale-data half is covered by the test below, through the toolbar's
   * refresh button. An earlier version of this comment claimed there was no
   * control to click — that was wrong: `useRegisterPullToRefresh` registers the
   * gesture, but the same `refresh()` is also wired to a visible button.
   */
  it('reports an unreadable overview rather than drawing it as zeros', async () => {
    mockGetSummary.mockResolvedValue({});

    renderWithRouter(<MedicalSuppliesPage />);

    expect(await screen.findByText(/Could not load the overview/i)).toBeInTheDocument();
    // The counters must not render at all: a "0" here is the failure mode.
    expect(screen.queryByText(/Expiring within/i)).not.toBeInTheDocument();
  });

  /**
   * The other half: a refresh that comes back malformed must surface the error
   * *without* wiping the numbers already on screen. Clearing them would replace
   * a known-good count with a blank, which is the same false all-clear as
   * rendering zeros — just arrived at from the other direction.
   */
  it('keeps the loaded counters visible when a refresh returns a malformed overview', async () => {
    renderWithRouter(<MedicalSuppliesPage />);
    expect(await screen.findByText(/Expiring within 30/i)).toBeInTheDocument();

    mockGetSummary.mockResolvedValue({ total_items: 12 });
    await userEvent.click(screen.getByRole('button', { name: /Refresh medical supplies/i }));

    expect(await screen.findByText(/Could not load the overview/i)).toBeInTheDocument();
    // The stale numbers stay up behind the error rather than being blanked.
    expect(screen.getByText(/Expiring within 30/i)).toBeInTheDocument();
  });

  it('names the page for the domain it holds', async () => {
    renderWithRouter(<MedicalSuppliesPage />);

    expect(await screen.findByRole('heading', { name: /Medical Supplies/i })).toBeInTheDocument();
  });

  it('points a gear manager at the gear page rather than implying it holds gear too', async () => {
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage');

    renderWithRouter(<MedicalSuppliesPage />);

    // Within the sentence: the Operations section strip carries an Inventory
    // link of its own for the same viewer.
    const aside = await screen.findByText(/It shares one catalog with gear and uniforms/i);
    expect(within(aside).getByRole('link', { name: /Inventory/i })).toHaveAttribute('href', '/inventory');
  });

  it('states the separation without linking it for someone who cannot open the catalogue', async () => {
    // The gear catalogue is manage-gated. An EMS supply officer holding only
    // the medical grants would have been sent to Access Denied by a sentence
    // that was never more than an aside — so the aside keeps its meaning and
    // drops its link.
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage_medical');

    renderWithRouter(<MedicalSuppliesPage />);
    await screen.findByRole('heading', { name: /Medical Supplies/i });

    const aside = screen.getByText(/It shares one catalog with gear and uniforms/i);
    expect(within(aside).queryByRole('link', { name: /Inventory/i })).not.toBeInTheDocument();
  });

  it('opens on expiring stock, which is what goes wrong quietly', async () => {
    renderWithRouter(<MedicalSuppliesPage />);

    expect(await screen.findByText('4x4 Gauze')).toBeInTheDocument();
    expect(screen.getByText('16d left')).toBeInTheDocument();
  });

  it('calls out an already-expired lot rather than showing a negative countdown', async () => {
    mockGetExpiringStock.mockResolvedValue([expiringLot({ days_until_expiration: -4 })]);

    renderWithRouter(<MedicalSuppliesPage />);

    expect(await screen.findByText('Expired 4d ago')).toBeInTheDocument();
  });

  it('hides the management actions from a member who can only view', async () => {
    renderWithRouter(<MedicalSuppliesPage />);
    await screen.findByRole('heading', { name: /Medical Supplies/i });

    expect(screen.queryByRole('button', { name: /Add supply/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Receive delivery/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import / export' })).not.toBeInTheDocument();
  });

  it('shows the management actions to a medical-only supply officer', async () => {
    // Holds inventory.manage_medical but not the broad inventory.manage.
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage_medical');

    renderWithRouter(<MedicalSuppliesPage />);

    expect(await screen.findByRole('button', { name: /Add supply/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Receive delivery/i })).toBeInTheDocument();
  });

  it('opens import and export from the actions row', async () => {
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage_medical');

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Import / export' }));

    expect(screen.getByRole('dialog', { name: /Import \/ export supplies/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export lot list/i })).toBeInTheDocument();
  });

  it('shows the management actions to a quartermaster holding only the broad grant', async () => {
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage');

    renderWithRouter(<MedicalSuppliesPage />);

    expect(await screen.findByRole('button', { name: /Add supply/i })).toBeInTheDocument();
  });

  it('never asks the API for an item type — the domain is the server’s to pin', async () => {
    renderWithRouter(<MedicalSuppliesPage />);

    // The exact filter object, so a future item_type sneaking into the payload
    // fails here rather than quietly letting the client choose its own domain.
    await waitFor(() =>
      expect(mockGetItems).toHaveBeenCalledWith(
        {
          search: undefined,
          category_id: undefined,
          skip: 0,
          limit: 200,
        },
        { signal: anyAbortSignal }
      )
    );
  });

  it('settles rapid search edits into one item request without reloading overview data', async () => {
    vi.useFakeTimers();
    try {
      renderWithRouter(<MedicalSuppliesPage />);
      await act(async () => Promise.resolve());
      mockGetItems.mockClear();
      mockGetSummary.mockClear();
      mockGetCategories.mockClear();
      mockGetExpiringStock.mockClear();

      fireEvent.click(screen.getByRole('tab', { name: /All supplies/i }));
      const input = screen.getByRole('searchbox', { name: /Search medical supplies/i });
      fireEvent.change(input, { target: { value: 'g' } });
      fireEvent.change(input, { target: { value: 'ga' } });
      fireEvent.change(input, { target: { value: 'gauze' } });

      await act(async () => vi.advanceTimersByTimeAsync(299));
      expect(mockGetItems).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTimeAsync(1));

      expect(mockGetItems).toHaveBeenCalledTimes(1);
      expect(mockGetItems).toHaveBeenCalledWith(
        { search: 'gauze', category_id: undefined, skip: 0, limit: 200 },
        { signal: anyAbortSignal }
      );
      expect(mockGetSummary).not.toHaveBeenCalled();
      expect(mockGetCategories).not.toHaveBeenCalled();
      expect(mockGetExpiringStock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not let an older item response replace newer search results', async () => {
    vi.useFakeTimers();
    const older = deferred<ReturnType<typeof itemResponse>>();
    const newer = deferred<ReturnType<typeof itemResponse>>();
    mockGetItems.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

    try {
      renderWithRouter(<MedicalSuppliesPage />);
      fireEvent.click(screen.getByRole('tab', { name: /All supplies/i }));
      fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
        target: { value: 'new' },
      });
      await act(async () => vi.advanceTimersByTimeAsync(300));

      await act(async () => newer.resolve(itemResponse('New result')));
      expect(screen.getByText('New result')).toBeInTheDocument();

      await act(async () => older.resolve(itemResponse('Older result')));
      expect(screen.getByText('New result')).toBeInTheDocument();
      expect(screen.queryByText('Older result')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the category from the list it loaded, not the stripped response field', async () => {
    // `category_name` is not on InventoryItemResponse, so the API never sends
    // it and every categorized supply used to render a dash.
    mockGetCategories.mockResolvedValue([{ id: 'cat-1', name: 'Airway' }]);
    mockGetItems.mockResolvedValue({
      items: [{ id: 'item-1', name: '4x4 Gauze', category_id: 'cat-1', quantity: 5 }],
      total: 1,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

    // The cell specifically — the category filter's <option> carries the same
    // text, and matching either one would pass without the table being right.
    expect(await screen.findByRole('cell', { name: 'Airway' })).toBeInTheDocument();
  });

  it('offers an edit action per supply to a manager', async () => {
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage_medical');
    mockGetItems.mockResolvedValue({
      items: [{ id: 'item-1', name: '4x4 Gauze', quantity: 5 }],
      total: 1,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

    expect(await screen.findByRole('button', { name: 'Edit 4x4 Gauze' })).toBeInTheDocument();
  });

  it('offers no edit action to a member who can only view', async () => {
    mockGetItems.mockResolvedValue({
      items: [{ id: 'item-1', name: '4x4 Gauze', quantity: 5 }],
      total: 1,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

    await screen.findByText('4x4 Gauze');
    expect(screen.queryByRole('button', { name: 'Edit 4x4 Gauze' })).not.toBeInTheDocument();
  });

  it('offers a retire action per supply to a manager', async () => {
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage_medical');
    mockGetItems.mockResolvedValue({
      items: [{ id: 'item-1', name: '4x4 Gauze', quantity: 5 }],
      total: 1,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

    expect(await screen.findByRole('button', { name: 'Retire 4x4 Gauze' })).toBeInTheDocument();
  });

  describe('sorting and bulk retire', () => {
    const twoItems = {
      items: [
        { id: 'item-1', name: '4x4 Gauze', quantity: 5 },
        { id: 'item-2', name: 'Tourniquet', quantity: 3 },
      ],
      total: 2,
      skip: 0,
      limit: 200,
    };

    beforeEach(() => {
      mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage_medical');
      mockGetItems.mockResolvedValue(twoItems);
    });

    const openStock = async () => {
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
      await screen.findByText('Tourniquet');
    };

    const lastItemsQuery = (): Record<string, unknown> => {
      const calls = mockGetItems.mock.calls as unknown[][];
      return (calls[calls.length - 1]?.[0] ?? {}) as Record<string, unknown>;
    };

    it('sorts on the server by the clicked column, ascending then descending', async () => {
      await openStock();

      await userEvent.click(screen.getByRole('button', { name: /Category/ }));
      await waitFor(() => expect(lastItemsQuery()).toMatchObject({ sort_by: 'category', sort_order: 'asc', skip: 0 }));

      await userEvent.click(screen.getByRole('button', { name: /Category/ }));
      await waitFor(() => expect(lastItemsQuery()).toMatchObject({ sort_by: 'category', sort_order: 'desc' }));
    });

    it('sorts by on-hand stock and by name', async () => {
      await openStock();

      await userEvent.click(screen.getByRole('button', { name: /On hand/ }));
      await waitFor(() => expect(lastItemsQuery()).toMatchObject({ sort_by: 'on_hand', sort_order: 'asc' }));

      await userEvent.click(screen.getByRole('button', { name: /^Item/ }));
      await waitFor(() => expect(lastItemsQuery()).toMatchObject({ sort_by: 'name', sort_order: 'asc' }));
    });

    it('sorts by next expiry on the server, shelf and trucks together', async () => {
      await openStock();

      await userEvent.click(screen.getByRole('button', { name: /Next expiry/ }));
      await waitFor(() =>
        expect(lastItemsQuery()).toMatchObject({ sort_by: 'next_expiry', sort_order: 'asc', skip: 0 })
      );

      await userEvent.click(screen.getByRole('button', { name: /Next expiry/ }));
      await waitFor(() => expect(lastItemsQuery()).toMatchObject({ sort_by: 'next_expiry', sort_order: 'desc' }));
    });

    it('retires the ticked supplies in one request after confirmation', async () => {
      mockBulkRetireItems.mockResolvedValue({ retired: ['item-1', 'item-2'], failed: [] });
      await openStock();

      await userEvent.click(screen.getByRole('checkbox', { name: 'Select 4x4 Gauze' }));
      await userEvent.click(screen.getByRole('checkbox', { name: 'Select Tourniquet' }));
      expect(screen.getByText('2 selected')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Retire selected' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Retire 2' }));

      await waitFor(() => expect(mockBulkRetireItems).toHaveBeenCalledWith(['item-1', 'item-2']));
    });

    it('offers no import and nothing to select at a shared station', async () => {
      mockUser.current = { timezone: 'America/New_York', station: { id: 's-1', areas: ['medical_supplies'] } };
      try {
        await openStock();

        expect(screen.getByRole('button', { name: 'Receive delivery' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Import / export' })).not.toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: /^Select/ })).not.toBeInTheDocument();
      } finally {
        mockUser.current = { timezone: 'America/New_York' };
      }
    });

    it('offers phones their own select-all, since the card layout hides the header', async () => {
      await openStock();

      await userEvent.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));

      expect(screen.getByRole('checkbox', { name: 'Select 4x4 Gauze' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Select Tourniquet' })).toBeChecked();
      // The row cell carries no "Select" caption for the phone card to repeat.
      const [selectCell] = within(screen.getByRole('row', { name: /Tourniquet/ })).getAllByRole('cell');
      expect(selectCell).toHaveAttribute('data-label', '');
    });

    it('selects every supply on the page from the header checkbox', async () => {
      await openStock();

      await userEvent.click(screen.getByRole('checkbox', { name: /Select every supply on this page/i }));

      expect(screen.getByRole('checkbox', { name: 'Select 4x4 Gauze' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Select Tourniquet' })).toBeChecked();
    });

    it('does nothing when the confirmation is declined', async () => {
      await openStock();

      await userEvent.click(screen.getByRole('checkbox', { name: 'Select Tourniquet' }));
      await userEvent.click(screen.getByRole('button', { name: 'Retire selected' }));
      await userEvent.click(await screen.findByRole('button', { name: /cancel|keep/i }));

      expect(mockBulkRetireItems).not.toHaveBeenCalled();
    });

    it('keeps the ones that could not be retired ticked', async () => {
      mockBulkRetireItems.mockResolvedValue({
        retired: ['item-1'],
        failed: [{ item_id: 'item-2', error: 'Cannot retire: item is currently assigned. Unassign it first.' }],
      });
      await openStock();

      await userEvent.click(screen.getByRole('checkbox', { name: /Select every supply on this page/i }));
      await userEvent.click(screen.getByRole('button', { name: 'Retire selected' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Retire 2' }));

      expect(await screen.findByText('1 selected')).toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: 'Select Tourniquet' })).toBeChecked();
    });

    it("shows each supply's size beside its name", async () => {
      mockGetItems.mockResolvedValue({
        items: [{ id: 'item-1', name: 'Oxygen Mask', size: 'Pediatric', quantity: 4 }],
        total: 1,
        skip: 0,
        limit: 200,
      });
      renderWithRouter(<MedicalSuppliesPage />);
      await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

      expect(await screen.findByText('· Pediatric')).toBeInTheDocument();
    });

    it('offers no selection to a member who can only view', async () => {
      mockCheckPermission.mockReturnValue(false);
      await openStock();

      expect(screen.queryByRole('checkbox', { name: 'Select Tourniquet' })).not.toBeInTheDocument();
    });
  });

  it('retires a supply through the medical-domain route after confirmation', async () => {
    // MSUP-16/22: the backend gained a domain-pinned retire route because
    // the general one requires inventory.manage, which a medical-only
    // manager does not hold -- this is the client side of that fix.
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage_medical');
    mockGetItems.mockResolvedValue({
      items: [{ id: 'item-1', name: '4x4 Gauze', quantity: 5 }],
      total: 1,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Retire 4x4 Gauze' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Retire' }));

    await waitFor(() => expect(mockRetireItem).toHaveBeenCalledWith('item-1'));
  });

  it('does not offer an editable On hand for a lot-stocked supply', async () => {
    // `quantity` and the lots are separate ledgers. Editing the box would
    // change a number this page never displays, behind a success toast.
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage_medical');
    mockGetCategories.mockResolvedValue([{ id: 'cat-1', name: 'Airway' }]);
    mockGetItems.mockResolvedValue({
      items: [
        {
          id: 'item-1',
          name: '4x4 Gauze',
          category_id: 'cat-1',
          quantity: 0,
          is_lot_stocked: true,
          lot_stock: 48,
        },
      ],
      total: 1,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit 4x4 Gauze' }));

    await screen.findByRole('heading', { name: /Edit medical supply/i });
    expect(screen.queryByLabelText('On hand')).not.toBeInTheDocument();
    expect(screen.getByText(/from stock lots/i)).toBeInTheDocument();
  });

  it('offers an editable On hand for a plainly counted supply', async () => {
    mockCheckPermission.mockImplementation((p: unknown) => p === 'inventory.manage_medical');
    mockGetCategories.mockResolvedValue([{ id: 'cat-1', name: 'Airway' }]);
    mockGetItems.mockResolvedValue({
      items: [{ id: 'item-2', name: 'Trauma Shears', category_id: 'cat-1', quantity: 6 }],
      total: 1,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Trauma Shears' }));

    await screen.findByRole('heading', { name: /Edit medical supply/i });
    expect(screen.getByLabelText('On hand')).toHaveValue(6);
  });

  it('reports the expiry window it actually queried', async () => {
    renderWithRouter(<MedicalSuppliesPage />);
    await waitFor(() => expect(mockGetExpiringStock).toHaveBeenCalledWith(30, undefined));

    expect(await screen.findByText(/Expiring within 30 days/i)).toBeInTheDocument();
  });

  it('presents the organization-wide low-stock summary for an unfiltered catalog', async () => {
    mockGetSummary.mockResolvedValue({ ...summary, low_stock: 7 });
    mockGetItems.mockResolvedValue({ items: [item()], total: 1, skip: 0, limit: 200 });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

    await screen.findByText('4x4 Gauze');
    assertOrganizationLowStockCount(7);
    expect(mockGetSummary).toHaveBeenCalledWith(30, undefined);
  });

  it('does not replace the organization-wide count with low-stock search results', async () => {
    mockGetSummary.mockResolvedValue({ ...summary, low_stock: 7 });
    mockGetItems.mockImplementation((filters: { search?: string }) =>
      Promise.resolve({ items: filters.search ? [item()] : [], total: filters.search ? 1 : 0, skip: 0, limit: 200 })
    );

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
      target: { value: 'gauze' },
    });

    await waitFor(() =>
      expect(mockGetItems).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'gauze' }), {
        signal: anyAbortSignal,
      })
    );
    assertOrganizationLowStockCount(7);
  });

  it('does not replace the organization-wide count with a category-filtered count', async () => {
    mockGetSummary.mockResolvedValue({ ...summary, low_stock: 7 });
    mockGetCategories.mockResolvedValue([{ id: 'cat-1', name: 'Airway' }]);
    mockGetItems.mockResolvedValue({ items: [item({ category_id: 'cat-1' })], total: 1, skip: 0, limit: 200 });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Filter by category/i }), 'cat-1');

    await waitFor(() =>
      expect(mockGetItems).toHaveBeenLastCalledWith(expect.objectContaining({ category_id: 'cat-1' }), {
        signal: anyAbortSignal,
      })
    );
    assertOrganizationLowStockCount(7);
  });

  it('does not let Next run ahead of a search that has not been requested yet', async () => {
    // Typing while already on page 0 makes setPage(0) a no-op, so no request
    // starts until the debounce expires. Next stayed live in that window, and
    // one click there meant the search itself was requested at skip 200 --
    // past its own first page, for a range like "Showing 201-5 of 5".
    mockGetItems.mockResolvedValue({
      items: [{ id: 'item-1', name: 'Gauze', quantity: 1 }],
      total: 201,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    expect(await screen.findByRole('button', { name: 'Next' })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
      target: { value: 'gauze' },
    });

    // Still on screen -- hiding the pager mid-type would be its own problem --
    // but inert until the typed query has actually been asked.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled());
  });

  it('does not keep a page range on screen for a query that failed', async () => {
    // itemPage still holds the previous response after a failure, so the range
    // and total would sit above an empty table, under the error that explains
    // why there are no rows.
    mockGetItems.mockResolvedValue({
      items: [{ id: 'item-1', name: 'Gauze', quantity: 1 }],
      total: 201,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    expect(await screen.findByText(/Showing 1–1 of 201/)).toBeInTheDocument();

    mockGetItems.mockRejectedValue(new Error('Supplies unavailable'));
    fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
      target: { value: 'gauze' },
    });

    await waitFor(() => expect(screen.queryByText(/Showing 1–1 of 201/)).not.toBeInTheDocument());
    // The pager itself stays: hiding it also removed the only way back to a
    // page that loads. Next is inert, because stepping forward on the previous
    // query's total would ask for page 2 of a query whose page 1 never came.
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('leaves Previous usable after a page request fails', async () => {
    // page and itemPage.skip disagree after a rejected Next -- page 1, skip 0
    // -- and keying Previous on skip disabled the one control that could get
    // back to a page that loads, stranding the officer on an empty table.
    mockGetItems.mockResolvedValue({
      items: [{ id: 'item-1', name: 'Gauze', quantity: 1 }],
      total: 201,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    expect(await screen.findByText(/Showing 1–1 of 201/)).toBeInTheDocument();

    mockGetItems.mockRejectedValueOnce(new Error('Supplies unavailable'));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled());
    expect(screen.getByText('Page 2')).toBeInTheDocument();

    // And it actually returns to a page that loads.
    await userEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText(/Showing 1–1 of 201/)).toBeInTheDocument();
  });

  it('does not report an empty catalogue while the first item request is still in flight', async () => {
    // The empty state is keyed off items.length, which is [] both before the
    // first response and after an empty one. Reporting "No medical supplies
    // yet" for the first is a false answer about the department's inventory,
    // and on a slow connection it is the only answer on screen.
    const pending = deferred<{ items: unknown[]; total: number; skip: number; limit: number }>();
    mockGetItems.mockReturnValue(pending.promise);

    renderWithRouter(<MedicalSuppliesPage />);
    await screen.findByRole('heading', { name: /Medical Supplies/i });
    await userEvent.click(screen.getByRole('tab', { name: 'All supplies' }));

    expect(screen.queryByText('No medical supplies yet')).not.toBeInTheDocument();

    await act(async () => {
      pending.resolve({ items: [], total: 0, skip: 0, limit: 200 });
    });

    // And once the server has actually said the catalogue is empty, it says so.
    expect(await screen.findByText('No medical supplies yet')).toBeInTheDocument();
  });

  it('says a search matched nothing rather than that the catalogue is empty', async () => {
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 200 });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: 'All supplies' }));
    fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
      target: { value: 'tourniquet' },
    });

    expect(await screen.findByText('No matching supplies')).toBeInTheDocument();
    expect(screen.queryByText('No medical supplies yet')).not.toBeInTheDocument();
  });

  it('reports a failed category load on the stock tab, where it costs the category names', async () => {
    // The stock tab still renders rows when the category list fails -- with a
    // dash for every category and a filter offering nothing -- so a tab that
    // reported nothing looked like a catalogue with no categories assigned
    // rather than a page half-loaded. The tab-level sentence this once
    // asserted is now the category section's own alert, with its own retry.
    mockGetCategories.mockRejectedValue(new Error('Categories unavailable'));
    mockGetItems.mockResolvedValue(itemResponse('4x4 Gauze'));

    renderWithRouter(<MedicalSuppliesPage />);
    await screen.findByRole('heading', { name: /Medical Supplies/i });
    await userEvent.click(screen.getByRole('tab', { name: 'All supplies' }));

    expect(await screen.findByText('4x4 Gauze')).toBeInTheDocument();
    expect(screen.getByText('Could not load the category list.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry category list' })).toBeInTheDocument();
  });

  // The word, not only the orange tint: the overview counts low items, and the
  // list was the only place to find which, by colour alone.
  it('says "Low" beside an item at or below its reorder point, and only there', async () => {
    mockGetItems.mockResolvedValue({
      items: [
        item({ id: 'low', name: 'Oral airway kit', quantity: 2, reorder_point: 5 }),
        item({ id: 'ok', name: 'Bag-valve mask', quantity: 9, reorder_point: 5 }),
      ],
      total: 2,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

    expect(await screen.findByRole('cell', { name: /^2\s*Low$/ })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '9' })).toBeInTheDocument();
  });

  it('does not call an empty catalog "Nothing expiring"', async () => {
    mockGetSummary.mockResolvedValue({ ...summary, total_items: 0, expiring_soon: 0, expired: 0, low_stock: 0 });
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 200 });
    mockGetExpiringStock.mockResolvedValue([]);

    renderWithRouter(<MedicalSuppliesPage />);

    expect(await screen.findByRole('heading', { name: 'No medical supplies yet' })).toBeInTheDocument();
    expect(screen.queryByText('Nothing expiring')).not.toBeInTheDocument();
  });

  it('names the way to the categories page', async () => {
    mockCheckPermission.mockReturnValue(true);
    renderWithRouter(<MedicalSuppliesPage />);

    expect(await screen.findByRole('link', { name: 'Categories' })).toHaveAttribute(
      'href',
      '/medical-supplies/categories'
    );
  });

  it('does not derive the organization-wide count from one page of a multi-page catalog', async () => {
    mockGetSummary.mockResolvedValue({ ...summary, total_items: 450, low_stock: 23 });
    mockGetItems.mockResolvedValue({
      items: [item({ is_lot_stocked: true, lot_stock: 3, quantity: 99 })],
      total: 450,
      skip: 0,
      limit: 200,
    });

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));

    // 3 in-date units against a reorder point of 5: low, and the cell says so.
    expect(await screen.findByRole('cell', { name: /^3\s*Low$/ })).toBeInTheDocument();
    assertOrganizationLowStockCount(23);
  });

  it('navigates beyond the first 200 supplies and reports the visible range', async () => {
    mockGetItems.mockImplementation(({ skip = 0 }: { skip?: number }) =>
      Promise.resolve({
        items: [{ id: `item-${skip}`, name: skip === 200 ? 'Supply 201' : 'Supply 1', quantity: 1 }],
        total: 201,
        skip,
        limit: 200,
      })
    );

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    expect(await screen.findByText('Showing 1–1 of 201')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Supply 201')).toBeInTheDocument();
    expect(screen.getByText('Showing 201–201 of 201')).toBeInTheDocument();
    expect(mockGetItems).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 200, limit: 200 }), {
      signal: anyAbortSignal,
    });
  });

  it('resets to the first page when a search filter changes', async () => {
    mockGetItems.mockImplementation(({ skip = 0 }: { skip?: number }) =>
      Promise.resolve({ items: [{ id: 'item-1', name: 'Gauze', quantity: 1 }], total: 201, skip, limit: 200 })
    );

    renderWithRouter(<MedicalSuppliesPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All supplies/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(mockGetItems).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 200 }), { signal: anyAbortSignal })
    );

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search medical supplies' }), 'gauze');

    await waitFor(() =>
      expect(mockGetItems).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'gauze', skip: 0 }), {
        signal: anyAbortSignal,
      })
    );
  });

  describe('paging the catalog', () => {
    it('does not step past the last page while a page request is in flight', async () => {
      // Next took its enabled state from the *previous* response, so a second
      // activation before this one landed asked for skip=400 on a 201-item
      // catalog: an empty table and a range reading "Showing 401-201 of 201".
      // The first attempt at this guard used `isLoading`, which starts true and
      // is only ever cleared -- so it said nothing about a later request, and
      // this test passed against the unfixed control.
      let releasePage2: ((value: unknown) => void) | undefined;
      mockGetItems
        .mockResolvedValueOnce({
          items: [{ id: 'item-0', name: 'Supply 1', quantity: 1 }],
          total: 201,
          skip: 0,
          limit: 200,
        })
        .mockImplementationOnce(() => new Promise((resolve) => (releasePage2 = resolve)));

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));
      await screen.findByText('Showing 1–1 of 201');

      await user.click(screen.getByRole('button', { name: 'Next' }));
      await waitFor(() => expect(releasePage2).toBeDefined());
      const callsAfterFirst = mockGetItems.mock.calls.length;

      // The page-2 request is still in flight. A second activation must not
      // start a third one.
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
      await user.click(screen.getByRole('button', { name: 'Next' }));

      expect(mockGetItems.mock.calls.length).toBe(callsAfterFirst);
      expect(mockGetItems).not.toHaveBeenCalledWith(expect.objectContaining({ skip: 400 }));
    });

    it('ignores a catalog response that a newer request has superseded', async () => {
      // Clicking Next and then editing the filter starts two loads. If the
      // older one lands last the table shows rows that do not match the visible
      // filter, with page at 0 and skip at 200 -- a state Previous cannot undo,
      // because decrementing page 0 is a no-op.
      let releaseOlder: ((value: unknown) => void) | undefined;
      mockGetItems
        .mockResolvedValueOnce({
          items: [{ id: 'item-1', name: 'Supply 1', quantity: 1 }],
          total: 201,
          skip: 0,
          limit: 200,
        })
        .mockImplementationOnce(() => new Promise((resolve) => (releaseOlder = resolve)))
        .mockResolvedValue({
          items: [{ id: 'item-9', name: 'Filtered Supply', quantity: 1 }],
          total: 1,
          skip: 0,
          limit: 200,
        });

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));
      await screen.findByText('Supply 1');

      // Page 2 is requested and hangs; the filter then changes and settles.
      await user.click(screen.getByRole('button', { name: 'Next' }));
      await waitFor(() => expect(releaseOlder).toBeDefined());
      fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
        target: { value: 'filtered' },
      });
      expect(await screen.findByText('Filtered Supply')).toBeInTheDocument();

      // The superseded page-2 response lands last and must be discarded.
      await act(async () => {
        releaseOlder?.({
          items: [{ id: 'item-200', name: 'Supply 201', quantity: 1 }],
          total: 201,
          skip: 200,
          limit: 200,
        });
        await Promise.resolve();
      });

      expect(screen.getByText('Filtered Supply')).toBeInTheDocument();
      expect(screen.queryByText('Supply 201')).not.toBeInTheDocument();
    });
  });
  describe('a section stands on its own', () => {
    it('shows a section that has settled while another is still hanging', async () => {
      // Promise.allSettled waits for the slowest before any section updates, so
      // one endpoint hanging to the API timeout held every other section on its
      // skeleton -- exactly the coupling the per-section split removes.
      mockGetCategories.mockImplementation(() => new Promise(() => {}));

      renderWithRouter(<MedicalSuppliesPage />);

      expect(await screen.findByText('4x4 Gauze')).toBeInTheDocument();
    });

    it('shows the overview as pending rather than simply absent', async () => {
      // The sections settle independently now, so a summary still in flight
      // after expiring stock arrives would leave the stat grid missing with
      // nothing to say it is coming: a half-loaded page that looks complete,
      // and tiles that appear later without warning.
      mockGetSummary.mockImplementation(() => new Promise(() => {}));

      renderWithRouter(<MedicalSuppliesPage />);

      // Expiring stock has landed while the summary has not.
      expect(await screen.findByText('4x4 Gauze')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /supplies at or below their reorder point/ })
      ).not.toBeInTheDocument();
      expect(screen.getByLabelText('Loading the overview')).toBeInTheDocument();
    });

    it('ignores a superseded request for the same section', async () => {
      // Two retries of one section -- or a retry overlapping the refresh --
      // otherwise both commit, and whichever lands last wins regardless of
      // which was asked for last.
      let failOlder: ((reason: Error) => void) | undefined;
      mockGetExpiringStock
        .mockRejectedValueOnce(new Error('Lots unavailable'))
        .mockImplementationOnce(() => new Promise((_resolve, reject) => (failOlder = reject)))
        .mockResolvedValue([expiringLot({ id: 'lot-2', item_name: 'Trauma Shears' })]);

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await screen.findByRole('alert');

      // First retry hangs; second supersedes it and succeeds.
      await user.click(screen.getByRole('button', { name: 'Retry expiring stock' }));
      await waitFor(() => expect(failOlder).toBeDefined());
      await user.click(screen.getByRole('button', { name: 'Retry expiring stock' }));
      expect(await screen.findByText('Trauma Shears')).toBeInTheDocument();

      // The older request now fails. It must not put its error back over the
      // newer success.
      await act(async () => {
        failOlder?.(new Error('Stale failure'));
        await Promise.resolve();
      });

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText('Trauma Shears')).toBeInTheDocument();
    });

    it('stops showing the previous query\u2019s rows once the filter changes', async () => {
      // The table kept the old rows under the newly selected filter, with no
      // loading or stale indication, until the request finished -- so the rows
      // on screen and the filter above them disagreed, silently.
      mockGetItems
        .mockResolvedValueOnce({
          items: [{ id: 'item-1', name: 'Trauma Shears', quantity: 6 }],
          total: 1,
          skip: 0,
          limit: 200,
        })
        .mockImplementation(() => new Promise(() => {}));

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));
      expect(await screen.findByText('Trauma Shears')).toBeInTheDocument();

      fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
        target: { value: 'gauze' },
      });

      await waitFor(() => expect(screen.queryByText('Trauma Shears')).not.toBeInTheDocument());
    });

    it('marks a section that loaded empty as stale when a later load fails', async () => {
      // A row count cannot tell "loaded, and there is nothing" from "never
      // loaded", so an empty-but-loaded section lost its stale marker.
      mockGetExpiringStock.mockResolvedValueOnce([]).mockRejectedValue(new Error('Lots unavailable'));

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      expect(await screen.findByText('Nothing expiring')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Refresh medical supplies' }));

      expect(await screen.findByText('Showing previously loaded data')).toBeInTheDocument();
    });

    it('does not claim a section is empty before it has ever loaded', async () => {
      // "Nothing expiring" is an assertion about the department's stock. A
      // section whose only request failed knows nothing and must not make it.
      mockGetExpiringStock.mockRejectedValue(new Error('Lots unavailable'));

      renderWithRouter(<MedicalSuppliesPage />);
      await screen.findByRole('alert');

      expect(screen.queryByText('Nothing expiring')).not.toBeInTheDocument();
    });

    it('keeps retained rows on screen while a retry of the same query runs', async () => {
      // The banner promises "showing previously loaded data" -- a skeleton over
      // those rows while a slow retry runs breaks that promise at exactly the
      // moment the data is being relied on. A retry asks the same question the
      // rows already answer, unlike a filter change, which does not.
      mockGetExpiringStock
        .mockResolvedValueOnce([expiringLot()])
        .mockRejectedValueOnce(new Error('Lots unavailable'))
        .mockImplementation(() => new Promise(() => {}));

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      expect(await screen.findByText('4x4 Gauze')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Refresh medical supplies' }));
      await screen.findByText('Showing previously loaded data');

      // The retry hangs. The rows it is retrying stay put.
      await user.click(screen.getByRole('button', { name: 'Retry expiring stock' }));
      await waitFor(() => expect(mockGetExpiringStock).toHaveBeenCalledTimes(3));
      expect(screen.getByText('4x4 Gauze')).toBeInTheDocument();
    });

    it('does not fall back to the previous filter\u2019s rows when the new filter fails', async () => {
      // The guard that hid mismatched rows only held while the request was in
      // flight. On rejection the loading flag drops and the old rows reappeared
      // under controls that disagree with them -- the filter says "gauze", the
      // table lists what was there before it.
      mockGetItems
        .mockResolvedValueOnce({
          items: [{ id: 'item-1', name: 'Trauma Shears', quantity: 6 }],
          total: 1,
          skip: 0,
          limit: 200,
        })
        .mockRejectedValue(new Error('Supplies unavailable'));

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));
      expect(await screen.findByText('Trauma Shears')).toBeInTheDocument();

      fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
        target: { value: 'gauze' },
      });

      await screen.findByText('Could not load the supply table.');
      expect(screen.queryByText('Trauma Shears')).not.toBeInTheDocument();
      // And the banner does not claim to be showing data it is not showing.
      expect(screen.queryByText('Showing previously loaded data')).not.toBeInTheDocument();
    });

    it('keeps the search box mounted while the item list reloads', async () => {
      // Skeletoning the whole section unmounted the focused input on the first
      // keystroke, so every character after it was typed into nothing until the
      // request settled -- a search box that cannot be typed into.
      mockGetItems
        .mockResolvedValueOnce({ items: [], total: 0, skip: 0, limit: 200 })
        .mockImplementation(() => new Promise(() => {}));

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));

      const box = screen.getByRole('searchbox', { name: /Search medical supplies/i });
      fireEvent.change(box, { target: { value: 'g' } });

      // The reload is in flight; the control the user is typing into survives it.
      await waitFor(() => expect(mockGetItems).toHaveBeenCalledTimes(2));
      expect(screen.getByRole('searchbox', { name: /Search medical supplies/i })).toBeInTheDocument();
    });

    it('reloads only the item list when a filter changes', async () => {
      // loadSections closes over the filters, so one effect keyed on it
      // reloaded all four sections per keystroke -- and because the newest
      // request per section wins, those superseded an explicit refresh's
      // requests, letting cached data land while the refresh was discarded.
      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));
      await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));
      const summaryCalls = mockGetSummary.mock.calls.length;
      const categoryCalls = mockGetCategories.mock.calls.length;
      const expiringCalls = mockGetExpiringStock.mock.calls.length;
      const itemCalls = mockGetItems.mock.calls.length;

      fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
        target: { value: 'gauze' },
      });

      await waitFor(() => expect(mockGetItems.mock.calls.length).toBeGreaterThan(itemCalls));
      expect(mockGetSummary.mock.calls.length).toBe(summaryCalls);
      expect(mockGetCategories.mock.calls.length).toBe(categoryCalls);
      expect(mockGetExpiringStock.mock.calls.length).toBe(expiringCalls);
    });

    it('does not call a supply uncategorized while the category list is loading', async () => {
      // A dash is an answer -- "this supply has no category" -- and the page is
      // not entitled to give it before the list that would name one arrives.
      mockGetCategories.mockImplementation(() => new Promise(() => {}));
      mockGetItems.mockResolvedValue({
        items: [{ id: 'item-1', name: 'Trauma Shears', quantity: 6, category_id: 'cat-1' }],
        total: 1,
        skip: 0,
        limit: 200,
      });

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));
      await screen.findByText('Trauma Shears');

      // The category reads as pending rather than as "no category", and the
      // filter says so too instead of offering a complete-looking set of one.
      expect(screen.getByText('…')).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Filter by category' })).toBeDisabled();
      expect(screen.getByRole('option', { name: 'Loading categories…' })).toBeInTheDocument();
    });

    it('does not call a supply uncategorized while a refresh is still fetching categories', async () => {
      // Same rule on a refresh as on the first load. Another session can add a
      // category and an item in it between loads, so a lookup that misses
      // while the list is in flight is a pending answer, not "uncategorized" --
      // even though this section has loaded successfully once already.
      mockGetItems.mockResolvedValue({
        items: [{ id: 'item-1', name: 'Trauma Shears', quantity: 6, category_id: 'cat-1' }],
        total: 1,
        skip: 0,
        limit: 200,
      });
      mockGetCategories.mockResolvedValue([{ id: 'cat-1', name: 'Airway' }]);

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));
      await screen.findByText('Trauma Shears');
      // Named, not pending: the category list is in hand for this one.
      expect(screen.queryByText('…')).not.toBeInTheDocument();

      // The refresh returns an item in a category the stale list cannot name,
      // and hangs on the categories that would name it.
      mockGetItems.mockResolvedValue({
        items: [{ id: 'item-2', name: 'Nasal Airway', quantity: 4, category_id: 'cat-2' }],
        total: 1,
        skip: 0,
        limit: 200,
      });
      mockGetCategories.mockImplementation(() => new Promise(() => {}));

      await user.click(screen.getByRole('button', { name: 'Refresh medical supplies' }));

      expect(await screen.findByText('Nasal Airway')).toBeInTheDocument();
      expect(screen.getByText('…')).toBeInTheDocument();
    });

    it('tells the add-supply flow the category list failed rather than that none exist', async () => {
      // The category alert lives on the stock tab, but Add supply is visible
      // from either. Opening it after a failed load showed "no categories
      // exist yet" -- advice that sends an officer to duplicate a category the
      // department already has, and that names no remedy for the real problem.
      mockCheckPermission.mockReturnValue(true);
      mockGetCategories.mockRejectedValue(new Error('Categories unavailable'));

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('button', { name: 'Add supply' }));

      expect(await screen.findByText(/The category list could not be loaded/i)).toBeInTheDocument();
      expect(screen.queryByText(/No medical supply categories exist yet/i)).not.toBeInTheDocument();
    });

    it('warns the add-supply flow that retained categories are out of date', async () => {
      // Options surviving a failed refresh is not the same as them being
      // current: one added since is missing, and one removed since is still
      // offered -- selectable right up to the save that rejects it.
      mockCheckPermission.mockReturnValue(true);
      mockGetCategories.mockResolvedValueOnce([{ id: 'cat-1', name: 'Airway' }]);

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));
      await screen.findByRole('option', { name: 'Airway' });

      mockGetCategories.mockRejectedValue(new Error('Categories unavailable'));
      await user.click(screen.getByRole('button', { name: 'Refresh medical supplies' }));
      await screen.findByText('Could not load the category list.');

      await user.click(screen.getByRole('button', { name: 'Add supply' }));

      expect(await screen.findByText(/Showing previously loaded categories/i)).toBeInTheDocument();
    });

    it('still tells the add-supply flow to create a category when none exist', async () => {
      mockCheckPermission.mockReturnValue(true);
      mockGetCategories.mockResolvedValue([]);

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('button', { name: 'Add supply' }));

      expect(await screen.findByText(/No medical supply categories exist yet/i)).toBeInTheDocument();
      expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument();
      // The page it names is otherwise reached only by a tag icon with no visible label.
      expect(screen.getByRole('link', { name: 'Medical Supply Categories' })).toHaveAttribute(
        'href',
        '/medical-supplies/categories'
      );
    });

    it('retires an item failure once the filter it belonged to is no longer on screen', async () => {
      // A failure answers one query. Left standing under a different filter's
      // controls it reads as that filter having failed, and its Retry re-runs
      // the query the user has already moved on from.
      mockGetItems.mockRejectedValueOnce(new Error('Supplies unavailable'));

      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await user.click(await screen.findByRole('tab', { name: /All supplies/i }));
      expect(await screen.findByText('Could not load the supply table.')).toBeInTheDocument();

      // The new query is left hanging on purpose. If it were allowed to
      // succeed it would clear `errors.items` on its own, and this test would
      // pass whether or not the alert is keyed to the query it belongs to --
      // which is exactly what it is here to prove.
      mockGetItems.mockImplementation(() => new Promise(() => {}));
      fireEvent.change(screen.getByRole('searchbox', { name: /Search medical supplies/i }), {
        target: { value: 'airway' },
      });

      await waitFor(() => expect(screen.queryByText('Could not load the supply table.')).not.toBeInTheDocument());
    });

    it('sends a user-initiated refresh past the response cache', async () => {
      // The shared client answers a GET from cache for 30s and serves a stale
      // one for 90s while swallowing the revalidation's failure -- so without a
      // bypass an explicit refresh reports success against old quantities.
      const user = userEvent.setup();
      renderWithRouter(<MedicalSuppliesPage />);
      await screen.findByText('4x4 Gauze');

      expect(mockGetSummary).toHaveBeenLastCalledWith(30, undefined);

      await user.click(screen.getByRole('button', { name: 'Refresh medical supplies' }));

      await waitFor(() => expect(mockGetSummary).toHaveBeenLastCalledWith(30, { bypassCache: true }));
    });
  });
});
