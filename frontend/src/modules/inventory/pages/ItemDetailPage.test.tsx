import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router';
import type { InventoryItem } from '../types';

const mockGetItem = vi.fn();
const mockGetCategories = vi.fn();
const mockGetStorageAreas = vi.fn();
const mockStation = vi.hoisted((): { current: { id: string } | null } => ({ current: null }));
const mockGetItemHistory = vi.fn();
const mockGetItemMaintenanceHistory = vi.fn();
const mockGetNFPACompliance = vi.fn();
const mockGetExposureRecords = vi.fn();
const mockGetLocations = vi.fn();
const mockCheckPermission = vi.fn();
const mockUnassignItem = vi.fn();
const mockCreateTemporaryLoan = vi.fn();
const mockCompleteDecon = vi.fn();
const mockCreateExposure = vi.fn();

vi.mock('../../../services/api', () => ({
  // Read by the Operations section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  inventoryService: {
    getItem: (...a: unknown[]) => mockGetItem(...a) as unknown,
    getCategories: (...a: unknown[]) => mockGetCategories(...a) as unknown,
    getStorageAreas: (...a: unknown[]) => mockGetStorageAreas(...a) as unknown,
    getItemHistory: (...a: unknown[]) => mockGetItemHistory(...a) as unknown,
    getItemMaintenanceHistory: (...a: unknown[]) => mockGetItemMaintenanceHistory(...a) as unknown,
    getNFPACompliance: (...a: unknown[]) => mockGetNFPACompliance(...a) as unknown,
    getExposureRecords: (...a: unknown[]) => mockGetExposureRecords(...a) as unknown,
    assignItem: vi.fn(),
    completeExposureDecon: (...a: unknown[]) => mockCompleteDecon(...a) as unknown,
    createExposureRecord: (...a: unknown[]) => mockCreateExposure(...a) as unknown,
    createTemporaryLoan: (...a: unknown[]) => mockCreateTemporaryLoan(...a) as unknown,
    unassignItem: (...a: unknown[]) => mockUnassignItem(...a) as unknown,
  },
}));

vi.mock('../../../services/facilitiesServices', () => ({
  locationsService: {
    getLocations: (...a: unknown[]) => mockGetLocations(...a) as unknown,
  },
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector?: (s: { checkPermission: (p: string) => boolean; user: unknown }) => unknown) => {
    const state = {
      checkPermission: (p: string) => mockCheckPermission(p) as boolean,
      user: mockStation.current ? { station: mockStation.current } : null,
    };
    return selector ? selector(state) : state;
  },
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../components/ItemFormModal', () => ({
  ItemFormModal: ({ isOpen, onSaved }: { isOpen: boolean; onSaved: () => void }) =>
    isOpen ? (
      <div>
        item-form-modal
        <button type="button" onClick={onSaved}>
          mock-save
        </button>
      </div>
    ) : null,
}));
vi.mock('../../../components/MemberPickerModal', () => ({
  MemberPickerModal: ({
    isOpen,
    onSelect,
  }: {
    isOpen: boolean;
    onSelect: (member: { userId: string; memberName: string }) => void;
  }) =>
    isOpen ? <button onClick={() => onSelect({ userId: 'u-1', memberName: 'Pat Smith' })}>Pat Smith</button> : null,
}));
// Stubbed: it imports its own inventoryService rather than the mocked one
// above, so rendered for real it sends a live request whose failure toasts
// after its test has ended, into whichever test runs next. It has its own tests.
vi.mock('../components/StockLotsPanel', () => ({ default: () => <div>stock-lots-panel</div> }));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import toast from 'react-hot-toast';
import ItemDetailPage from './ItemDetailPage';
import { formatDate } from '../../../utils/dateFormatting';
import { withoutKeys } from '../../../test/withoutKeys';

const makeItem = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'it-1',
  organization_id: 'org-1',
  name: 'Thermal Camera',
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

// The app shell mounts ConfirmProvider; the assign and unassign dialogs need it to ask before discarding.
const renderPage = (entry = '/inventory/items/it-1') =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/inventory/items/:id" element={<ItemDetailPage />} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

describe('ItemDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetItem.mockResolvedValue(makeItem());
    mockGetCategories.mockResolvedValue([]);
    mockGetStorageAreas.mockResolvedValue([]);
    mockGetLocations.mockResolvedValue([]);
    mockGetItemHistory.mockResolvedValue({ events: [] });
    mockGetItemMaintenanceHistory.mockResolvedValue([]);
    mockGetNFPACompliance.mockResolvedValue(null);
    mockGetExposureRecords.mockResolvedValue([]);
    mockCheckPermission.mockReturnValue(true);
  });

  it('loads and renders the item', async () => {
    renderPage();
    expect((await screen.findAllByText('Thermal Camera')).length).toBeGreaterThan(0);
    expect(mockGetItem).toHaveBeenCalledWith('it-1');
  });

  describe('exposures', () => {
    const nfpaCategory = {
      id: 'cat-1',
      name: 'Turnouts',
      item_type: 'ppe',
      nfpa_tracking_enabled: true,
      requires_maintenance: false,
    };
    const exposure = {
      id: 'exp-1',
      item_id: 'it-1',
      exposure_type: 'structure_fire',
      exposure_date: '2026-01-10',
      decon_required: true,
      decon_completed: false,
    };
    beforeEach(() => {
      mockGetItem.mockResolvedValue(makeItem({ category_id: 'cat-1' }));
      mockGetCategories.mockResolvedValue([nfpaCategory]);
      mockGetExposureRecords.mockReset();
      mockGetExposureRecords.mockResolvedValue([exposure]);
      mockCompleteDecon.mockReset();
      mockCompleteDecon.mockResolvedValue({});
      mockCreateExposure.mockReset();
      mockCreateExposure.mockResolvedValue({});
    });

    it('are not shown or asked for at a shared station', async () => {
      mockStation.current = { id: 's1' };
      try {
        renderPage('/inventory/items/it-1?tab=exposures');
        expect(await screen.findByRole('button', { name: 'NFPA Compliance' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Exposures' })).not.toBeInTheDocument();
        await waitFor(() => expect(mockGetItemHistory).toHaveBeenCalled());
        expect(mockGetExposureRecords).not.toHaveBeenCalled();
      } finally {
        mockStation.current = null;
      }
    });

    it('closes a pending decontamination', async () => {
      const user = userEvent.setup();
      renderPage('/inventory/items/it-1?tab=exposures');
      await user.click(await screen.findByRole('button', { name: 'Record decon done' }));
      fireEvent.change(screen.getByLabelText('Date done'), { target: { value: '2026-01-12' } });
      await user.type(screen.getByLabelText('Method (optional)'), 'Extractor');
      await user.click(screen.getByRole('button', { name: 'Record' }));

      await waitFor(() =>
        expect(mockCompleteDecon).toHaveBeenCalledWith('it-1', 'exp-1', {
          decon_completed_date: '2026-01-12',
          decon_method: 'Extractor',
        })
      );
      expect(mockGetExposureRecords).toHaveBeenCalledTimes(2);
    });

    it('does not file decon as done once "required" is unticked', async () => {
      const user = userEvent.setup();
      renderPage('/inventory/items/it-1?tab=exposures');
      await user.click(await screen.findByRole('button', { name: '+ Add Exposure' }));
      const required = screen.getByRole('checkbox', { name: 'Decon required' });
      await user.click(required);
      await user.click(screen.getByRole('checkbox', { name: 'Decon completed' }));
      fireEvent.change(screen.getByLabelText('Decon Completed Date'), { target: { value: '2026-01-12' } });
      await user.click(required);
      fireEvent.change(screen.getByLabelText('Exposure Date'), { target: { value: '2026-01-10' } });
      await user.click(screen.getByRole('button', { name: 'Log Exposure' }));

      await waitFor(() => expect(mockCreateExposure).toHaveBeenCalledTimes(1));
      expect(mockCreateExposure.mock.calls[0]?.[1]).toMatchObject({
        decon_required: false,
        decon_completed: false,
        decon_completed_date: undefined,
      });
    });

    it('says a tab did not load instead of calling it empty', async () => {
      mockGetExposureRecords.mockRejectedValueOnce(new Error('Network Error'));
      renderPage('/inventory/items/it-1?tab=exposures');

      expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
      expect(screen.queryByText('No exposure records found.')).not.toBeInTheDocument();
    });
  });

  it('shows how many of a pool item are on hand whatever its type', async () => {
    mockGetItem.mockResolvedValue(makeItem({ tracking_type: 'pool', quantity: 42, quantity_issued: 3 }));
    renderPage();
    expect(await screen.findByText('Qty On Hand')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
  });

  it('does not offer to assign an item that is not available', async () => {
    mockGetItem.mockResolvedValue(makeItem({ status: 'in_maintenance' }));
    renderPage();
    expect(await screen.findByText('Not currently assigned')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign Item' })).not.toBeInTheDocument();
  });

  it('creates a check-in-able loan when the quartermaster chooses Temporary', async () => {
    mockCreateTemporaryLoan.mockResolvedValue({ id: 'loan-1' });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Assign Item' }));
    await user.click(screen.getByRole('button', { name: 'Pat Smith' }));
    await user.click(screen.getByRole('radio', { name: 'Temporary' }));
    fireEvent.change(screen.getByLabelText('Return date'), { target: { value: '2099-10-01T15:00' } });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assign to Pat Smith' }));
    expect(mockCreateTemporaryLoan.mock.calls).toEqual([
      [{ item_id: 'it-1', user_id: 'u-1', expected_return_at: '2099-10-01T15:00:00.000Z' }],
    ]);
  });

  it('lets a long unbroken name wrap inside its column instead of running into the next one', async () => {
    // A name with no spaces (a pasted URL, a part number) has no break point, so
    // the grid track only shrinks if the cell can go below its content width.
    const longName = 'n'.repeat(255);
    mockGetItem.mockResolvedValue(makeItem({ name: longName }));
    renderPage();

    const field = (await screen.findAllByTestId('detail-field')).find((f) => within(f).queryByText(longName));

    expect(field).toBeDefined();
    expect(field).toHaveClass('min-w-0');
    expect(within(field as HTMLElement).getByText(longName)).toHaveClass('break-words');
  });

  it('says whether a label has been printed for the item', async () => {
    renderPage();
    expect(await screen.findByText('Needs a label')).toBeInTheDocument();
  });

  it('names who confirmed the label when the API says', async () => {
    mockGetItem.mockResolvedValue(
      makeItem({ label_printed_at: '2026-09-20T15:00:00Z', label_printed_by_name: 'Quarter Master' })
    );
    renderPage();

    expect(
      await screen.findByText(`${formatDate('2026-09-20T15:00:00Z', 'UTC')} by Quarter Master`)
    ).toBeInTheDocument();
  });

  it('lists every confirmed label print in the history', async () => {
    mockGetItemHistory.mockResolvedValue({
      events: [
        {
          type: 'label_printed',
          id: 'lp-2',
          date: '2026-09-20T15:00:00Z',
          summary: 'Label printed by Quarter Master',
          details: { user_name: 'Quarter Master', label_value: 'INV-0501' },
        },
        {
          type: 'label_printed',
          id: 'lp-1',
          date: '2026-09-01T10:00:00Z',
          summary: 'Label printed by Quarter Master',
          details: { user_name: 'Quarter Master', label_value: 'INV-0500' },
        },
      ],
    });
    renderPage();

    expect(await screen.findAllByText('Label printed by Quarter Master')).toHaveLength(2);
    expect(screen.getByText(/INV-0500/)).toBeInTheDocument();
  });

  it('shows the date the label was confirmed printed', async () => {
    mockGetItem.mockResolvedValue(makeItem({ label_printed_at: '2026-09-20T15:00:00Z' }));
    renderPage();
    await screen.findAllByText('Thermal Camera');
    expect(screen.queryByText('Needs a label')).not.toBeInTheDocument();
    expect(screen.getByText(formatDate('2026-09-20T15:00:00Z', 'UTC'))).toBeInTheDocument();
  });

  describe('after an edit changes what the label shows', () => {
    const labelled = makeItem({ barcode: 'INV-1', serial_number: 'SN-1', label_printed_at: '2026-09-20T15:00:00Z' });

    const editAndSave = async (after: InventoryItem) => {
      const user = userEvent.setup();
      mockGetItem.mockReset();
      mockGetItem.mockResolvedValueOnce(labelled).mockResolvedValue(after);
      renderPage();
      await user.click(await screen.findByRole('button', { name: /Edit/ }));
      await user.click(screen.getByRole('button', { name: 'mock-save' }));
      return user;
    };

    it('says the old label no longer scans when the backend cleared the mark', async () => {
      await editAndSave(withoutKeys({ ...labelled, barcode: 'INV-2' }, 'label_printed_at'));

      expect(await screen.findByText(/no longer scans to it/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Print label' })).toHaveAttribute(
        'href',
        '/inventory/print-labels?ids=it-1'
      );
    });

    it('names the printed text that changed when the code did not', async () => {
      await editAndSave({ ...labelled, name: 'Thermal Imager', serial_number: 'SN-2' });

      expect(await screen.findByText(/still shows its old name and serial number/)).toBeInTheDocument();
    });

    it('stays quiet for an edit that touches nothing printed', async () => {
      await editAndSave({ ...labelled, notes: 'Charger in the bag' });

      await waitFor(() => expect(mockGetItem).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('link', { name: 'Print label' })).not.toBeInTheDocument();
    });

    it('stays quiet for an item that never had a label', async () => {
      const user = userEvent.setup();
      mockGetItem.mockReset();
      mockGetItem.mockResolvedValueOnce(makeItem()).mockResolvedValue(makeItem({ name: 'Renamed' }));
      renderPage();
      await user.click(await screen.findByRole('button', { name: /Edit/ }));
      await user.click(screen.getByRole('button', { name: 'mock-save' }));

      await waitFor(() => expect(mockGetItem).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('link', { name: 'Print label' })).not.toBeInTheDocument();
    });

    it('can be dismissed', async () => {
      const user = await editAndSave({ ...labelled, serial_number: 'SN-2' });

      await user.click(await screen.findByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByText(/still shows its old/)).not.toBeInTheDocument();
    });
  });

  it('shows the lot ledger total, not the stale quantity column, for a lot-stocked uniform pool item', async () => {
    // Lots and `quantity` are separate ledgers -- receiving a lot never
    // touches the column, so a lot-stocked item's `quantity` is stale/zero.
    // The backend attaches `lot_stock`/`is_lot_stocked` on the detail
    // response for exactly this reason; this card must read them.
    mockGetItem.mockResolvedValue(
      makeItem({
        category_id: 'cat-uniform',
        tracking_type: 'pool',
        quantity: 0,
        is_lot_stocked: true,
        lot_stock: 12,
      })
    );
    mockGetCategories.mockResolvedValue([
      {
        id: 'cat-uniform',
        organization_id: 'org-1',
        name: 'Uniforms',
        item_type: 'uniform',
        requires_assignment: false,
        requires_serial_number: false,
        requires_maintenance: false,
        nfpa_tracking_enabled: false,
        active: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);

    renderPage();

    expect(await screen.findByText('Qty On Hand')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('falls back to the quantity column for an item with no lots', async () => {
    mockGetItem.mockResolvedValue(
      makeItem({
        category_id: 'cat-uniform',
        tracking_type: 'pool',
        quantity: 7,
        is_lot_stocked: false,
      })
    );
    mockGetCategories.mockResolvedValue([
      {
        id: 'cat-uniform',
        organization_id: 'org-1',
        name: 'Uniforms',
        item_type: 'uniform',
        requires_assignment: false,
        requires_serial_number: false,
        requires_maintenance: false,
        nfpa_tracking_enabled: false,
        active: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);

    renderPage();

    expect(await screen.findByText('Qty On Hand')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('shows an error state when the item fails to load', async () => {
    mockGetItem.mockRejectedValue(new Error('boom'));
    renderPage();
    // Error state surfaces the message and a recovery link back to the list.
    expect(await screen.findByRole('link', { name: /Back to Items/ })).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
  });

  it('loads history events on the default tab', async () => {
    mockGetItemHistory.mockResolvedValue({
      events: [
        { type: 'checkout', id: 'h-1', date: '2026-02-01T00:00:00Z', summary: 'Checked out to Engine 1', details: {} },
      ],
    });
    renderPage();
    await waitFor(() => expect(mockGetItemHistory).toHaveBeenCalledWith('it-1'));
    expect(await screen.findByText('Lent to Engine 1')).toBeInTheDocument();
  });

  // The history names everyone who has held the item and the server refuses it
  // below inventory.manage. A member opening their own issued coat was shown
  // "Insufficient permissions" over an empty History tab.
  describe('for a member without the manage permission', () => {
    beforeEach(() => {
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(false);
    });

    it('neither offers nor requests the history', async () => {
      renderPage();
      await screen.findAllByText('Thermal Camera');

      expect(screen.queryByRole('button', { name: 'History' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Stock Lots' })).toBeInTheDocument();
      expect(mockGetItemHistory).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('does not request the history from a link that names the tab', async () => {
      renderPage('/inventory/items/it-1?tab=history');
      await screen.findAllByText('Thermal Camera');

      expect(mockGetItemHistory).not.toHaveBeenCalled();
    });
  });

  it('reads a missing NFPA record as none started rather than as an error', async () => {
    mockGetCategories.mockResolvedValue([
      { id: 'cat-1', name: 'Turnout Gear', item_type: 'ppe', nfpa_tracking_enabled: true },
    ]);
    mockGetItem.mockResolvedValue(makeItem({ category_id: 'cat-1' }));
    mockGetNFPACompliance.mockRejectedValue({
      response: { status: 404, data: { detail: 'No NFPA compliance record found for this item' } },
    });
    renderPage('/inventory/items/it-1?tab=nfpa');

    expect(await screen.findByText('No NFPA compliance data available.')).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('opens the edit modal', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Thermal Camera');

    await user.click(screen.getByRole('button', { name: /Edit/ }));
    expect(await screen.findByText('item-form-modal')).toBeInTheDocument();
  });

  it('hides the edit action without the manage permission', async () => {
    mockCheckPermission.mockReturnValue(false);
    renderPage();
    await screen.findAllByText('Thermal Camera');

    expect(screen.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument();
  });
});

// Owner decision 2026-11-01: unassigning from the item page asks first, and
// records the condition the gear came back in, as the Returns screen does.
describe('ItemDetailPage unassign', () => {
  const assigned = () => makeItem({ status: 'assigned', assigned_to_user_id: 'u-1', assigned_to_name: 'Pat Smith' });

  beforeEach(() => {
    mockGetItem.mockReset();
    mockGetCategories.mockReset();
    mockGetStorageAreas.mockReset();
    mockGetLocations.mockReset();
    mockGetItemHistory.mockReset();
    mockUnassignItem.mockReset();
    mockCheckPermission.mockReset();
    mockGetItem.mockResolvedValue(assigned());
    mockGetCategories.mockResolvedValue([]);
    mockGetStorageAreas.mockResolvedValue([]);
    mockGetLocations.mockResolvedValue([]);
    mockGetItemHistory.mockResolvedValue({ events: [] });
    mockUnassignItem.mockResolvedValue({ message: 'Item unassigned successfully' });
    mockCheckPermission.mockReturnValue(true);
  });

  it('asks before unassigning, and does nothing when kept', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Unassign' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Pat Smith');
    await user.click(within(dialog).getByRole('button', { name: 'Keep it assigned' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockUnassignItem).not.toHaveBeenCalled();
  });

  it('requires a return condition and sends it with the notes', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Unassign' }));
    const dialog = await screen.findByRole('dialog');

    // Nothing chosen: the condition is flagged on its question, and nothing is sent.
    const confirm = within(dialog).getByRole('button', { name: 'Unassign and record return' });
    await user.click(confirm);
    expect(within(dialog).getByRole('group', { name: /What condition/ })).toHaveAccessibleDescription(
      'Choose the condition it came back in.'
    );
    expect(mockUnassignItem).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('radio', { name: 'Damaged' }));
    await user.type(within(dialog).getByLabelText(/Return notes/), 'Torn sleeve');
    await user.click(confirm);

    await waitFor(() =>
      expect(mockUnassignItem).toHaveBeenCalledWith('it-1', {
        return_condition: 'damaged',
        return_notes: 'Torn sleeve',
      })
    );
    expect(toast.success).toHaveBeenCalledWith('Item unassigned');
  });

  it('omits blank notes rather than sending an empty string', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Unassign' }));
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('radio', { name: 'Good' }));
    await user.click(within(dialog).getByRole('button', { name: 'Unassign and record return' }));

    await waitFor(() =>
      expect(mockUnassignItem).toHaveBeenCalledWith('it-1', { return_condition: 'good', return_notes: undefined })
    );
  });

  it('puts a refused return note on its field, announced, and stays open', async () => {
    const user = userEvent.setup();
    mockUnassignItem.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'return_notes', message: 'Value is too long.' }] } },
    });
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Unassign' }));
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('radio', { name: 'Good' }));
    await user.type(within(dialog).getByLabelText(/Return notes/), 'Scuffed');
    await user.click(within(dialog).getByRole('button', { name: 'Unassign and record return' }));

    const notes = within(dialog).getByLabelText(/Return notes/);
    await waitFor(() =>
      expect(notes).toHaveAccessibleDescription('Return notes is too long — keep it to 2000 characters.')
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('asks before discarding a condition already chosen', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Unassign' }));
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('radio', { name: 'Good' }));
    await user.click(within(dialog).getByRole('button', { name: 'Keep it assigned' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByRole('radio', { name: 'Good' })).toBeChecked();
  });
});
