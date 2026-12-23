import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import StorageAreasPage from './StorageAreasPage';
import type { StorageAreaResponse, Location } from '../types';

const setViewportWidth = (width: number) => {
  vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
    matches: query === '(min-width: 768px)' ? width >= 768 : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
};

const hierarchySnapshot = () => {
  const tree = screen.getByTestId('storage-area-tree');
  // Scoped testing-library queries, not raw DOM traversal: the "Back" button
  // is matched by its accessible name, rows/path text by data-testid (row
  // order/nesting is siblings-in-tree, so `within(row)` never picks up a
  // different row's path span).
  const backButton = within(tree).queryByRole('button', { name: /^Back from/ });
  return {
    backLabel: backButton?.getAttribute('aria-label') ?? null,
    rows: within(tree)
      .getAllByTestId('storage-area-row')
      .map((row) => ({
        id: row.dataset.storageAreaRow,
        path: within(row).getByTestId('storage-area-row-path').getAttribute('title'),
        paddingLeft: row.style.paddingLeft,
        hasMobileIndicator: row.classList.contains('border-l-2'),
      })),
  };
};

const mockGetLocations = vi.fn();
const mockGetFacilities = vi.fn();
const mockGetStorageAreas = vi.fn();
const mockCreateStorageArea = vi.fn();
const mockUpdateStorageArea = vi.fn();
const mockDeleteStorageArea = vi.fn();
const mockGetItems = vi.fn();

vi.mock('../../../services/api', () => ({
  // Read by the Operations section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  locationsService: {
    getLocations: (...a: unknown[]) => mockGetLocations(...a) as unknown,
  },
  facilitiesService: {
    getFacilities: (...a: unknown[]) => mockGetFacilities(...a) as unknown,
  },
  inventoryService: {
    getStorageAreas: (...a: unknown[]) => mockGetStorageAreas(...a) as unknown,
    createStorageArea: (...a: unknown[]) => mockCreateStorageArea(...a) as unknown,
    updateStorageArea: (...a: unknown[]) => mockUpdateStorageArea(...a) as unknown,
    deleteStorageArea: (...a: unknown[]) => mockDeleteStorageArea(...a) as unknown,
    getItems: (...a: unknown[]) => mockGetItems(...a) as unknown,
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

const makeArea = (overrides: Partial<StorageAreaResponse> = {}): StorageAreaResponse => ({
  id: 'a-rack',
  organization_id: 'org-1',
  name: 'Rack A',
  storage_type: 'rack',
  sort_order: 0,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  children: [],
  item_count: 0,
  ...overrides,
});

const makeRoom = (overrides: Partial<Location> = {}): Location => ({
  id: 'room-1',
  organization_id: 'org-1',
  name: 'Apparatus Bay',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

describe('StorageAreasPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLocations.mockResolvedValue([]);
    mockGetFacilities.mockResolvedValue([]);
    mockGetStorageAreas.mockResolvedValue([]);
    mockCreateStorageArea.mockResolvedValue({});
    mockUpdateStorageArea.mockResolvedValue({});
    mockDeleteStorageArea.mockResolvedValue({});
    setViewportWidth(1024);
  });

  it.each([320, 375])('matches the mobile three-level hierarchy snapshot at %ipx', async (width) => {
    setViewportWidth(width);
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ id: 'cab', name: 'Cab', item_count: 4 }),
      makeArea({ id: 'medical', name: 'Medical bag', parent_id: 'cab', item_count: 12 }),
      makeArea({ id: 'airway', name: 'Airway pouch', parent_id: 'medical', item_count: 3 }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Cab');

    await user.click(screen.getByRole('button', { name: 'Open Cab' }));
    await user.click(screen.getByRole('button', { name: 'Open Medical bag' }));
    expect(screen.getByLabelText('Cab › Medical bag › Airway pouch')).toBeInTheDocument();
    expect(screen.queryByText('Cab', { selector: '[aria-hidden="true"]' })).not.toBeInTheDocument();

    expect(hierarchySnapshot()).toMatchSnapshot();
  });

  it.each([768, 1024])('matches the desktop three-level hierarchy snapshot at %ipx', async (width) => {
    setViewportWidth(width);
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ id: 'cab', name: 'Cab', item_count: 4 }),
      makeArea({ id: 'medical', name: 'Medical bag', parent_id: 'cab', item_count: 12 }),
      makeArea({ id: 'airway', name: 'Airway pouch', parent_id: 'medical', item_count: 3 }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Cab');

    await user.click(screen.getByRole('button', { name: 'Expand Cab' }));
    await user.click(screen.getByRole('button', { name: 'Expand Medical bag' }));
    expect(screen.getByLabelText('Cab › Medical bag › Airway pouch')).toBeInTheDocument();

    expect(hierarchySnapshot()).toMatchSnapshot();
  });

  it('shows every storage area when no facility or room is selected', async () => {
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ id: 'a-1', name: 'Rack A', location_id: 'room-1' }),
      makeArea({ id: 'a-2', name: 'Cabinet B', location_id: 'room-2' }),
      makeArea({ id: 'a-3', name: 'Homeless Bin' }),
    ]);
    renderWithRouter(<StorageAreasPage />);

    expect(await screen.findByText('Rack A')).toBeInTheDocument();
    expect(screen.getByText('Cabinet B')).toBeInTheDocument();
    expect(screen.getByText('Homeless Bin')).toBeInTheDocument();
    expect(mockGetStorageAreas).toHaveBeenCalledWith({ flat: true });
  });

  it('makes the whole name the drill-in target on a phone', async () => {
    // The chevron is 24px and sits at the row's left edge; a fingertip aimed
    // at the name — which is what looks tappable — did nothing, and a
    // near-miss to the right hit the item-count button instead.
    setViewportWidth(375);
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ id: 'cab', name: 'Cab', item_count: 4 }),
      makeArea({ id: 'medical', name: 'Medical bag', parent_id: 'cab', item_count: 12 }),
    ]);
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Cab');

    const opener = screen.getByRole('button', { name: 'Open Cab' });

    // One control per row, not two with the same name, and it carries the
    // name rather than sitting beside it.
    expect(screen.getAllByRole('button', { name: 'Open Cab' })).toHaveLength(1);
    expect(opener).toHaveTextContent('Cab');
    expect(opener.className).toContain('min-h-11');
  });

  it('leaves the chevron as the control on a laptop, where rows expand', async () => {
    setViewportWidth(1024);
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ id: 'cab', name: 'Cab', item_count: 4 }),
      makeArea({ id: 'medical', name: 'Medical bag', parent_id: 'cab', item_count: 12 }),
    ]);
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Cab');

    expect(screen.getByRole('button', { name: 'Expand Cab' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Open Cab' })).not.toBeInTheDocument();
  });

  it('says so plainly when the organization has no storage areas at all', async () => {
    renderWithRouter(<StorageAreasPage />);
    expect(await screen.findByText('No storage areas yet.')).toBeInTheDocument();
  });

  it('lists the facilities the rooms belong to, named from the facilities API', async () => {
    mockGetLocations.mockResolvedValue([
      makeRoom({ id: 'room-1', facility_id: 'fac-1', building: 'Station 1' }),
      makeRoom({ id: 'room-2', name: 'Storage Closet', facility_id: 'fac-1', building: 'Station 1' }),
      makeRoom({ id: 'room-3', name: 'Annex Loft', building: 'Annex' }),
    ]);
    mockGetFacilities.mockResolvedValue([{ id: 'fac-1', name: 'Station 1 — Headquarters' }]);
    renderWithRouter(<StorageAreasPage />);

    expect(await screen.findByRole('option', { name: 'Station 1 — Headquarters' })).toBeInTheDocument();
    // A hand-entered location with no facility record still groups by building.
    expect(screen.getByRole('option', { name: 'Annex' })).toBeInTheDocument();
    // One option per facility, not one per room: two rooms in Station 1, one entry.
    const facilitySelect = await screen.findByLabelText(/Facility/);
    expect(within(facilitySelect).getAllByRole('option')).toHaveLength(3);
  });

  it('scopes the tree to the picked facility, then to the picked room', async () => {
    mockGetLocations.mockResolvedValue([
      makeRoom({ id: 'room-1', facility_id: 'fac-1', building: 'Station 1' }),
      makeRoom({ id: 'room-2', name: 'Storage Closet', facility_id: 'fac-1', building: 'Station 1' }),
      makeRoom({ id: 'room-3', name: 'Annex Loft', facility_id: 'fac-2', building: 'Annex' }),
    ]);
    mockGetFacilities.mockResolvedValue([
      { id: 'fac-1', name: 'Station 1' },
      { id: 'fac-2', name: 'Annex' },
    ]);
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ id: 'a-1', name: 'Bay Rack', location_id: 'room-1' }),
      makeArea({ id: 'a-2', name: 'Closet Shelf', location_id: 'room-2' }),
      makeArea({ id: 'a-3', name: 'Loft Bin', location_id: 'room-3' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Bay Rack');

    await user.selectOptions(screen.getByLabelText(/Facility/), 'fac-1');
    expect(screen.getByText('Bay Rack')).toBeInTheDocument();
    expect(screen.getByText('Closet Shelf')).toBeInTheDocument();
    expect(screen.queryByText('Loft Bin')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Room/), 'room-2');
    expect(screen.queryByText('Bay Rack')).not.toBeInTheDocument();
    expect(screen.getByText('Closet Shelf')).toBeInTheDocument();
  });

  it('keeps a child area with its parent when the child carries no room of its own', async () => {
    mockGetLocations.mockResolvedValue([makeRoom({ id: 'room-1', facility_id: 'fac-1', building: 'Station 1' })]);
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ id: 'a-1', name: 'Bay Rack', location_id: 'room-1' }),
      makeArea({ id: 'a-2', name: 'Top Shelf', parent_id: 'a-1' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Bay Rack');

    await user.selectOptions(screen.getByLabelText(/Room/), 'room-1');
    await user.click(screen.getByRole('button', { name: 'Expand Bay Rack' }));
    expect(screen.getByText('Top Shelf')).toBeInTheDocument();
  });

  it('still renders the picker when the facilities API is not permitted', async () => {
    mockGetLocations.mockResolvedValue([makeRoom({ id: 'room-1', facility_id: 'fac-1', building: 'Station 1' })]);
    mockGetFacilities.mockRejectedValue(new Error('403'));
    renderWithRouter(<StorageAreasPage />);

    expect(await screen.findByRole('option', { name: 'Station 1' })).toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('shows an error toast when locations fail to load', async () => {
    mockGetLocations.mockRejectedValue(new Error('nope'));
    renderWithRouter(<StorageAreasPage />);
    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1));
  });

  it('creates a storage area without asking for a barcode', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('No storage areas yet.');

    // Header button and empty-state button both open the same modal.
    await user.click(screen.getAllByRole('button', { name: /Add Storage Area/ })[0] as HTMLElement);
    await user.type(await screen.findByPlaceholderText('e.g. Rack A-1'), 'New Rack');

    const barcodeField = screen.getByLabelText('Barcode');
    expect(barcodeField).toHaveAttribute('readonly');
    expect(barcodeField).toHaveValue('');

    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(mockCreateStorageArea).toHaveBeenCalledTimes(1));
    const payload = mockCreateStorageArea.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({ name: 'New Rack' });
    expect(payload).not.toHaveProperty('barcode');
    expect(mockToastSuccess).toHaveBeenCalledWith('Storage area created');
  });

  describe('add storage area dialog refusing a save', () => {
    beforeEach(() => {
      mockCreateStorageArea.mockReset();
      mockCreateStorageArea.mockResolvedValue({});
      mockToastError.mockReset();
    });

    const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
      renderWithRouter(<StorageAreasPage />);
      await screen.findByText('No storage areas yet.');
      await user.click(screen.getAllByRole('button', { name: /Add Storage Area/ })[0] as HTMLElement);
    };

    it('names the missing name under its field and focuses it', async () => {
      const user = userEvent.setup();
      await openDialog(user);
      await user.click(await screen.findByRole('button', { name: 'Create' }));

      const name = screen.getByRole('textbox', { name: /^Name/ });
      expect(name).toHaveAttribute('aria-invalid', 'true');
      expect(name).toHaveAttribute('aria-required', 'true');
      expect(name).toHaveAccessibleDescription('Enter a name for the storage area.');
      expect(name).toHaveFocus();
      expect(mockCreateStorageArea).not.toHaveBeenCalled();
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it('puts a 422 on the field the server names', async () => {
      mockCreateStorageArea.mockRejectedValue({
        response: { status: 422, data: { detail: [{ field: 'label', message: 'Value is too long.' }] } },
      });
      const user = userEvent.setup();
      await openDialog(user);
      await user.type(await screen.findByPlaceholderText('e.g. Rack A-1'), 'New Rack');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      const label = await screen.findByRole('textbox', { name: 'Label', description: 'Value is too long.' });
      expect(label).toHaveAttribute('aria-invalid', 'true');
      expect(label).toHaveFocus();
    });

    it('shows a server failure inside the dialog rather than as a toast', async () => {
      mockCreateStorageArea.mockRejectedValue(new Error('Storage service unavailable'));
      const user = userEvent.setup();
      await openDialog(user);
      await user.type(await screen.findByPlaceholderText('e.g. Rack A-1'), 'New Rack');
      await user.click(screen.getByRole('button', { name: 'Create' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Storage service unavailable');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(mockToastError).not.toHaveBeenCalled();
    });
  });

  it('saves the rest of an edit and keeps a refused field flagged, open', async () => {
    mockGetStorageAreas.mockResolvedValue([makeArea()]);
    mockUpdateStorageArea.mockReset();
    mockUpdateStorageArea
      .mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ field: 'label', message: 'Value is too long.' }] } },
      })
      .mockResolvedValueOnce({});
    mockToastSuccess.mockReset();
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Rack A');
    await user.click(screen.getByRole('button', { name: 'Edit Rack A' }));
    await user.type(await screen.findByRole('textbox', { name: 'Description' }), 'Top shelf');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(mockUpdateStorageArea).toHaveBeenCalledTimes(2));
    expect(mockUpdateStorageArea.mock.calls[1]?.[1]).not.toHaveProperty('label');
    expect(mockUpdateStorageArea.mock.calls[1]?.[1]).toMatchObject({ description: 'Top shelf' });
    expect(screen.getByRole('alert')).toHaveTextContent('Storage area saved, except label.');
    expect(screen.getByRole('textbox', { name: 'Label' })).toHaveAccessibleDescription('Value is too long.');
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('asks before Cancel discards a typed name', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('No storage areas yet.');
    await user.click(screen.getAllByRole('button', { name: /Add Storage Area/ })[0] as HTMLElement);
    await user.type(await screen.findByPlaceholderText('e.g. Rack A-1'), 'New Rack');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByPlaceholderText('e.g. Rack A-1')).toHaveValue('New Rack');
  });

  it('shows the assigned barcode read-only when editing', async () => {
    mockGetStorageAreas.mockResolvedValue([makeArea({ barcode: 'SA-000007' })]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Rack A');

    await user.click(screen.getByRole('button', { name: 'Edit Rack A' }));
    const barcodeField = await screen.findByLabelText('Barcode');
    expect(barcodeField).toHaveValue('SA-000007');
    expect(barcodeField).toHaveAttribute('readonly');
  });

  it('renders matching areas from a search query', async () => {
    mockGetStorageAreas.mockResolvedValue([makeArea(), makeArea({ id: 'a-bin', name: 'Bin 4' })]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Rack A');

    await user.type(screen.getByPlaceholderText(/Search storage areas/), 'Rack');

    expect(await screen.findByText('Rack A')).toBeInTheDocument();
    expect(screen.queryByText('Bin 4')).not.toBeInTheDocument();
    // Search reads the already-loaded set rather than re-querying the API.
    expect(mockGetStorageAreas).toHaveBeenCalledTimes(1);
  });

  it('finds an area by its barcode', async () => {
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ barcode: 'SA-000012' }),
      makeArea({ id: 'a-bin', name: 'Bin 4' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Rack A');

    await user.type(screen.getByPlaceholderText(/Search storage areas/), 'SA-000012');

    expect(await screen.findByText('Rack A')).toBeInTheDocument();
    expect(screen.queryByText('Bin 4')).not.toBeInTheDocument();
  });

  it('edits an area surfaced through search', async () => {
    mockGetStorageAreas.mockResolvedValue([makeArea()]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Rack A');
    await user.type(screen.getByPlaceholderText(/Search storage areas/), 'Rack');
    await screen.findByText('Rack A');

    await user.click(screen.getByRole('button', { name: 'Edit Rack A' }));
    expect(await screen.findByText('Edit Storage Area')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(mockUpdateStorageArea).toHaveBeenCalledTimes(1));
    expect(mockUpdateStorageArea.mock.calls[0]?.[0]).toBe('a-rack');
  });

  // Delete only deactivates the area, so its items kept pointing at it and
  // read "--" for their location everywhere; the dialog said "move them" and
  // then deleted anyway.
  it('waits for an area to be emptied before deleting it', async () => {
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ item_count: 2 }),
      makeArea({ id: 'a-shelf', name: 'Shelf 1', parent_id: 'a-rack' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Rack A');

    await user.click(screen.getByRole('button', { name: 'Delete Rack A' }));
    expect(await screen.findByText(/Move them to another storage area first/)).toBeInTheDocument();
    expect(screen.getByText(/nested inside it/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(mockDeleteStorageArea).not.toHaveBeenCalled();
  });

  it('offers no toggle for an area with nothing nested in it', async () => {
    setViewportWidth(1024);
    mockGetStorageAreas.mockResolvedValue([makeArea()]);
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Rack A');

    expect(screen.queryByRole('button', { name: /^(Expand|Collapse)/ })).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button').filter((b) => !b.getAttribute('aria-label') && !b.textContent?.trim())
    ).toEqual([]);
  });

  it('deletes an area after confirmation', async () => {
    mockGetStorageAreas.mockResolvedValue([makeArea()]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Rack A');

    await user.click(screen.getByRole('button', { name: 'Delete Rack A' }));
    expect(await screen.findByText('Delete Storage Area')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mockDeleteStorageArea).toHaveBeenCalledTimes(1));
    expect(mockDeleteStorageArea.mock.calls[0]?.[0]).toBe('a-rack');
    expect(mockToastSuccess).toHaveBeenCalledWith('"Rack A" deleted');
  });

  describe('printing labels', () => {
    beforeEach(() => {
      window.history.pushState({}, '', '/inventory/storage-areas');
      mockGetStorageAreas.mockResolvedValue([
        makeArea({ id: 'rack-a', name: 'Rack A', barcode: 'SA-000001' }),
        makeArea({ id: 'shelf-1', name: 'Shelf 1', parent_id: 'rack-a', barcode: 'SA-000002' }),
        makeArea({ id: 'rack-b', name: 'Rack B', barcode: 'SA-000003' }),
      ]);
    });

    const printedIds = () => new URLSearchParams(window.location.search).get('ids')?.split(',');

    it('prints every area in view from the header', async () => {
      const user = userEvent.setup();
      renderWithRouter(<StorageAreasPage />);
      await screen.findByText('Rack A');

      await user.click(screen.getByRole('button', { name: 'Print 3 labels' }));

      expect(window.location.pathname).toBe('/inventory/storage-areas/print-labels');
      expect(printedIds()).toEqual(['rack-a', 'shelf-1', 'rack-b']);
    });

    it('narrows the header print to the search results', async () => {
      const user = userEvent.setup();
      renderWithRouter(<StorageAreasPage />);
      await screen.findByText('Rack A');

      await user.type(screen.getByRole('textbox', { name: /Search storage areas/ }), 'Rack B');
      await user.click(await screen.findByRole('button', { name: 'Print 1 label' }));

      expect(printedIds()).toEqual(['rack-b']);
    });

    it('prints one area from its row', async () => {
      const user = userEvent.setup();
      renderWithRouter(<StorageAreasPage />);
      await screen.findByText('Rack B');

      await user.click(screen.getByRole('button', { name: 'Print label for Rack B' }));

      expect(window.location.pathname).toBe('/inventory/storage-areas/print-labels');
      expect(printedIds()).toEqual(['rack-b']);
    });
  });

  describe('jumping to a scanned shelf', () => {
    beforeEach(() => {
      window.history.pushState({}, '', '/inventory/storage-areas');
      mockGetStorageAreas.mockResolvedValue([
        makeArea({ id: 'rack-a', name: 'Rack A', barcode: 'SA-000001' }),
        makeArea({ id: 'shelf-1', name: 'Shelf 1', parent_id: 'rack-a', barcode: 'SA-000002' }),
        makeArea({ id: 'rack-b', name: 'Rack B', barcode: 'SA-000003' }),
      ]);
    });

    const focusedRow = () =>
      screen.queryAllByTestId('storage-area-row').find((row) => row.getAttribute('aria-current') === 'true') ?? null;

    const scan = async (user: ReturnType<typeof userEvent.setup>, code: string) => {
      await user.click(screen.getByRole('button', { name: 'Scan shelf label' }));
      await user.type(screen.getByLabelText(/Scan or type a shelf label/), `${code}{Enter}`);
    };

    it('opens the tree down to the scanned area and marks it', async () => {
      const user = userEvent.setup();
      renderWithRouter(<StorageAreasPage />);
      await screen.findByText('Rack A');
      expect(screen.queryByText('Shelf 1')).not.toBeInTheDocument();

      // Lower case: some scanners are configured to emit it.
      await scan(user, 'sa-000002');

      expect(await screen.findByText('Shelf 1')).toBeInTheDocument();
      expect(focusedRow()?.getAttribute('data-storage-area-row')).toBe('shelf-1');
      expect(new URLSearchParams(window.location.search).get('area')).toBe('shelf-1');
      // The scan panel closes once it has found the shelf.
      expect(screen.queryByLabelText(/Scan or type a shelf label/)).not.toBeInTheDocument();
    });

    it('says so when no area carries the code', async () => {
      const user = userEvent.setup();
      renderWithRouter(<StorageAreasPage />);
      await screen.findByText('Rack A');

      await scan(user, 'SA-999999');

      expect(await screen.findByText('No storage area has the barcode SA-999999.')).toBeInTheDocument();
      expect(focusedRow()).toBeNull();
    });

    it('clears a search that would hide the scanned area', async () => {
      const user = userEvent.setup();
      renderWithRouter(<StorageAreasPage />);
      await screen.findByText('Rack A');
      await user.type(screen.getByRole('textbox', { name: /Search storage areas/ }), 'Rack B');

      await scan(user, 'SA-000002');

      expect(await screen.findByText('Shelf 1')).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: /Search storage areas/ })).toHaveValue('');
    });

    it('opens put-away on the shelf in view', async () => {
      window.history.pushState({}, '', '/inventory/storage-areas?area=shelf-1');
      const user = userEvent.setup();
      renderWithRouter(<StorageAreasPage />);
      await waitFor(() => expect(focusedRow()?.getAttribute('data-storage-area-row')).toBe('shelf-1'));

      await user.click(screen.getByRole('button', { name: 'Put away' }));

      expect(screen.getByText('Rack A › Shelf 1')).toBeInTheDocument();
      expect(screen.getByLabelText(/Scan or type a shelf or item barcode/)).toBeInTheDocument();
    });

    it('opens the contents check on the area in view', async () => {
      window.history.pushState({}, '', '/inventory/storage-areas?area=shelf-1');
      const user = userEvent.setup();
      renderWithRouter(<StorageAreasPage />);
      await waitFor(() => expect(focusedRow()?.getAttribute('data-storage-area-row')).toBe('shelf-1'));

      await user.click(screen.getByRole('button', { name: 'Check contents' }));

      expect(screen.getByText('Rack A › Shelf 1')).toBeInTheDocument();
      expect(screen.getByLabelText(/Scan or type a container or item barcode/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Check contents' })).toHaveAttribute('aria-expanded', 'true');
    });

    it.each([1024, 375])('opens straight to an area linked with ?area= at %ipx', async (width) => {
      setViewportWidth(width);
      window.history.pushState({}, '', '/inventory/storage-areas?area=shelf-1');
      renderWithRouter(<StorageAreasPage />);

      // By the row, not its text: on a phone the name renders as a split path.
      await waitFor(() => expect(focusedRow()?.getAttribute('data-storage-area-row')).toBe('shelf-1'));
    });
  });
});

describe('StorageAreasPage — a failed load', () => {
  beforeEach(() => {
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([]);
    mockGetFacilities.mockReset();
    mockGetFacilities.mockResolvedValue([]);
    mockGetStorageAreas.mockReset();
    mockGetStorageAreas.mockResolvedValue([]);
    setViewportWidth(1024);
  });

  it('says the storage areas failed to load instead of "No storage areas yet", and retries', async () => {
    mockGetStorageAreas.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('boom');
    expect(screen.queryByText('No storage areas yet.')).not.toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No storage areas yet.')).toBeInTheDocument();
  });
});

describe('StorageAreasPage — items, parents and search results', () => {
  beforeEach(() => {
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([
      makeRoom({ id: 'room-1', name: 'Bay' }),
      makeRoom({ id: 'room-2', name: 'Office' }),
    ]);
    mockGetFacilities.mockReset();
    mockGetFacilities.mockResolvedValue([]);
    mockGetStorageAreas.mockReset();
    mockUpdateStorageArea.mockReset();
    mockUpdateStorageArea.mockResolvedValue({});
    mockGetItems.mockReset();
    setViewportWidth(1024);
  });

  const item = (n: number, overrides: Record<string, unknown> = {}) => ({
    id: `i-${n}`,
    name: `Mask ${n}`,
    status: 'available',
    condition: 'good',
    tracking_type: 'pool',
    quantity: 0,
    ...overrides,
  });

  it('says the items failed to load rather than that there are none, and retries', async () => {
    mockGetStorageAreas.mockResolvedValue([makeArea({ item_count: 1 })]);
    mockGetItems.mockRejectedValueOnce(new Error('offline'));
    mockGetItems.mockResolvedValue({ items: [item(1, { is_lot_stocked: true, lot_stock: 12 })], total: 1 });
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await user.click(await screen.findByRole('button', { name: 'Show 1 item in Rack A' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('offline');
    expect(screen.queryByText('No items found in this area.')).not.toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('qty: 12')).toBeInTheDocument();
  });

  it('says how many of the items it shows, and shows more', async () => {
    mockGetStorageAreas.mockResolvedValue([makeArea({ item_count: 60 })]);
    mockGetItems.mockImplementation(({ limit }: { limit: number }) =>
      Promise.resolve({ items: Array.from({ length: Math.min(limit, 60) }, (_, n) => item(n)), total: 60 })
    );
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await user.click(await screen.findByRole('button', { name: 'Show 60 items in Rack A' }));

    expect(await screen.findByText('Showing 50 of 60')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Mask 59')).toBeInTheDocument();
    expect(screen.queryByText(/^Showing/)).not.toBeInTheDocument();
  });

  it('keeps a parent outside the filter, and does not move a shelf into the filtered room', async () => {
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ id: 'p', name: 'Cage', location_id: 'room-2' }),
      makeArea({ id: 'c', name: 'Shelf', parent_id: 'p', location_id: 'room-1' }),
      makeArea({ id: 'g', name: 'Bin', parent_id: 'c' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Cage');
    await user.selectOptions(screen.getByLabelText('Room'), 'room-1');

    await user.click(screen.getByRole('button', { name: 'Edit Shelf' }));
    const parent = await screen.findByLabelText('Parent Area');
    expect(parent).toHaveValue('p');
    // Nested inside the shelf, so the server would refuse it.
    expect(within(parent).queryByRole('option', { name: /Bin/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Expand Shelf' }));
    await user.click(screen.getByRole('button', { name: 'Edit Bin' }));
    await user.click(await screen.findByRole('button', { name: 'Update' }));
    await waitFor(() =>
      expect(mockUpdateStorageArea).toHaveBeenCalledWith('g', expect.objectContaining({ location_id: null }))
    );
  });

  it('lists every search result with its path', async () => {
    mockGetStorageAreas.mockResolvedValue([
      makeArea({ id: 'r1', name: 'Shelf rack' }),
      makeArea({ id: 's1', name: 'Shelf 1', parent_id: 'r1' }),
      makeArea({ id: 'r2', name: 'Cabinet' }),
      makeArea({ id: 's2', name: 'Shelf 1', parent_id: 'r2' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<StorageAreasPage />);
    await screen.findByText('Cabinet');
    await user.type(screen.getByPlaceholderText(/Search storage areas/), 'shelf');

    expect(await screen.findByText('3 results found')).toBeInTheDocument();
    expect(screen.getAllByTestId('storage-area-row-path').map((n) => n.textContent)).toEqual([
      'Shelf rack',
      'Shelf rack › Shelf 1',
      'Cabinet › Shelf 1',
    ]);
  });
});
