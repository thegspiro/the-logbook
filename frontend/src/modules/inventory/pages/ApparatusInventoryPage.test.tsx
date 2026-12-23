import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockGetApparatusInventory = vi.fn();
const mockReportItemUsed = vi.fn();
const mockClearItemRestock = vi.fn();
const mockSwapItemLot = vi.fn();
const mockSetItemQuantity = vi.fn();
const mockGetItemDeployedLots = vi.fn();
const mockUpdateDeployedLot = vi.fn();
const mockGetApparatusOptions = vi.fn();

// Equipment-check calls moved to modules/inventory when checklists
// became an Inventory feature; the scheduling service re-exports it.
vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getApparatusInventory: (...a: unknown[]) => mockGetApparatusInventory(...a) as unknown,
    reportItemUsed: (...a: unknown[]) => mockReportItemUsed(...a) as unknown,
    clearItemRestock: (...a: unknown[]) => mockClearItemRestock(...a) as unknown,
    swapItemLot: (...a: unknown[]) => mockSwapItemLot(...a) as unknown,
    setItemQuantity: (...a: unknown[]) => mockSetItemQuantity(...a) as unknown,
    getItemDeployedLots: (...a: unknown[]) => mockGetItemDeployedLots(...a) as unknown,
    updateDeployedLot: (...a: unknown[]) => mockUpdateDeployedLot(...a) as unknown,
  },
}));

// The picker reads the auth-only scheduling endpoint, not the apparatus
// module's roster: this page is crew-level and regular members do not hold
// `apparatus.view`.
vi.mock('../../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getApparatusOptions: (...a: unknown[]) => mockGetApparatusOptions(...a) as unknown,
  },
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

// The page gates Undo/Swap on inventory.check_manage / inventory.manage.
// Default to a manager so the action flows stay exercised; individual tests
// flip the mock to a member view. (vi.clearAllMocks clears calls, not this
// creation-time implementation.)
const mockCheckPermission = vi.fn<(permission: string) => boolean>(() => true);
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({
    checkPermission: (permission: string) => mockCheckPermission(permission),
  }),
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

import ApparatusInventoryPage from './ApparatusInventoryPage';

const makeItem = (overrides = {}) => ({
  templateItemId: 'ti-1',
  itemName: '4x4 Gauze',
  checkType: 'count',
  isExpired: false,
  restockNeeded: false,
  isShort: false,
  readyStock: 0,
  readyLots: [],
  deployedLots: [],
  ...overrides,
});

const inventory = (items: ReturnType<typeof makeItem>[]) => ({
  apparatusId: 'app-1',
  apparatusName: 'Engine 1',
  compartments: [{ compartmentId: 'c-1', compartmentName: 'Front Bumper', items }],
});

describe('ApparatusInventoryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // `renderWithRouter` wraps a real BrowserRouter over jsdom's one shared
    // history, and the page writes its choice back as `?apparatus=<id>`. Every
    // test that picks an apparatus therefore leaves that in the URL, and the
    // next render starts with it already selected — which is a page that
    // loads inventory immediately. Reset the address, as the sibling suites
    // that hit this do.
    window.history.pushState({}, '', '/scheduling/apparatus-inventory');
    // clearAllMocks clears calls, not return values: the member-view test
    // installs `false` here and it would otherwise stand for the rest of the
    // file. Re-establish the manager default every test so a single test's
    // override cannot outlive it (CLAUDE.md pitfall #28).
    mockCheckPermission.mockReturnValue(true);
    mockGetApparatusOptions.mockReset();
    mockGetApparatusOptions.mockResolvedValue({
      options: [
        {
          id: 'app-1',
          name: 'Engine 1',
          unit_number: 'E-1',
          apparatus_type: 'engine',
          source: 'apparatus',
        },
      ],
      source: 'apparatus',
    });
    mockGetApparatusInventory.mockResolvedValue(inventory([makeItem()]));
    mockReportItemUsed.mockResolvedValue({ templateItemId: 'ti-1', restockNeeded: true });
    mockClearItemRestock.mockResolvedValue({ templateItemId: 'ti-1', restockNeeded: false });
    mockSwapItemLot.mockResolvedValue({ templateItemId: 'ti-1', remainingQuantity: 4, restockNeeded: false });
    mockSetItemQuantity.mockResolvedValue({ templateItemId: 'ti-1', restockNeeded: false, isShort: false });
    mockGetItemDeployedLots.mockResolvedValue({
      templateItemId: 'ti-1',
      itemName: 'Epinephrine',
      targetQuantity: 2,
      quantityOnTruck: 2,
      isShort: false,
      unitOfMeasure: 'Each',
      lots: [
        { id: 'dl-1', lotNumber: 'LOT-A', expirationDate: '2026-11-30', quantity: 1, isExpired: false },
        { id: 'dl-2', lotNumber: 'LOT-B', expirationDate: '2027-06-30', quantity: 1, isExpired: false },
      ],
    });
    mockUpdateDeployedLot.mockResolvedValue({
      templateItemId: 'ti-1',
      itemName: 'Epinephrine',
      targetQuantity: 2,
      quantityOnTruck: 1,
      isShort: true,
      lots: [{ id: 'dl-2', lotNumber: 'LOT-B', expirationDate: '2027-06-30', quantity: 1, isExpired: false }],
    });
  });

  /** Choose the one apparatus in the fleet, which triggers the inventory load. */
  const selectApparatus = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByRole('option', { name: /E-1/ });
    await user.selectOptions(screen.getByLabelText('Apparatus'), 'app-1');
    await screen.findByText('4x4 Gauze');
  };

  it('asks for an apparatus before loading anything', async () => {
    renderWithRouter(<ApparatusInventoryPage />);
    await screen.findByRole('option', { name: /E-1/ });
    expect(mockGetApparatusInventory).not.toHaveBeenCalled();
  });

  it('fills the picker without reading the apparatus module roster', async () => {
    // This page is crew-level by its own route gate and by the backend gate on
    // the inventory it loads, and regular members do not hold `apparatus.view`.
    // Filling the picker from `GET /apparatus` 403'd them into an empty select
    // on the one apparatus page they are sent to.
    renderWithRouter(<ApparatusInventoryPage />);

    await screen.findByRole('option', { name: /E-1/ });
    expect(mockGetApparatusOptions).toHaveBeenCalled();
  });

  it('offers only apparatus the inventory endpoint can resolve', async () => {
    // `/scheduling/apparatus-options` falls back to BasicApparatus records and
    // then to hardcoded defaults when the module is off or empty. Neither has a
    // row behind `/equipment-checks/apparatus/{id}/inventory`, so offering one
    // would put an id in the picker that cannot load.
    mockGetApparatusOptions.mockResolvedValue({
      options: [
        {
          id: 'app-1',
          name: 'Engine 1',
          unit_number: 'E-1',
          apparatus_type: 'engine',
          source: 'apparatus',
        },
        {
          id: 'basic-9',
          name: 'Rescue 9',
          unit_number: 'R-9',
          apparatus_type: 'rescue',
          source: 'basic',
        },
        { name: 'Ladder 1', apparatus_type: 'ladder', source: 'default' },
      ],
      source: 'apparatus',
    });

    renderWithRouter(<ApparatusInventoryPage />);

    await screen.findByRole('option', { name: /E-1/ });
    expect(screen.queryByRole('option', { name: /R-9/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Ladder 1/ })).not.toBeInTheDocument();
  });

  it('says each change saved, with no Save button to press', async () => {
    const user = userEvent.setup();
    mockGetApparatusInventory.mockResolvedValue(inventory([makeItem({ targetQuantity: 4, quantityOnTruck: 4 })]));
    renderWithRouter(<ApparatusInventoryPage />);

    // No back button: the Scheduling tab it returned to is gone, and the
    // Operations section strip and breadcrumbs carry the way out.
    expect(screen.queryByRole('button', { name: 'Back to Scheduling' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save inventory' })).not.toBeInTheDocument();
    await selectApparatus(user);
    expect(screen.getByRole('status')).toHaveTextContent('All changes saved');

    let finishUse: (value: unknown) => void = () => undefined;
    mockReportItemUsed.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishUse = resolve;
        })
    );
    await user.click(screen.getByRole('button', { name: 'Record one 4x4 Gauze used' }));
    expect(screen.getByRole('status')).toHaveTextContent('Saving…');
    finishUse({ templateItemId: 'ti-1', restockNeeded: true });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('All changes saved'));
  });

  it('does not claim changes were saved when the last one failed', async () => {
    const user = userEvent.setup();
    mockGetApparatusInventory.mockResolvedValue(inventory([makeItem({ targetQuantity: 4, quantityOnTruck: 4 })]));
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);
    mockReportItemUsed.mockRejectedValueOnce(new Error('offline'));

    await user.click(screen.getByRole('button', { name: 'Record one 4x4 Gauze used' }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent("Last change didn't save"));
    expect(mockToastError).toHaveBeenCalledWith('offline');
  });

  it('filters the list to the items a summary chip counts, and back', async () => {
    const user = userEvent.setup();
    mockGetApparatusInventory.mockResolvedValue({
      apparatusId: 'app-1',
      compartments: [
        {
          compartmentId: 'c-1',
          compartmentName: 'Front Bumper',
          items: [makeItem(), makeItem({ templateItemId: 'ti-2', itemName: 'Epinephrine', isExpired: true })],
        },
        {
          compartmentId: 'c-2',
          compartmentName: 'Jump bag',
          items: [makeItem({ templateItemId: 'ti-3', itemName: 'BVM' })],
        },
      ],
    });
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    const expiredChip = screen.getByRole('button', { name: /1 expired/ });
    await user.click(expiredChip);
    expect(expiredChip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Epinephrine')).toBeInTheDocument();
    expect(screen.queryByText('4x4 Gauze')).not.toBeInTheDocument();
    // A location with nothing matching drops out rather than showing an empty card.
    expect(screen.queryByText('Jump bag')).not.toBeInTheDocument();

    await user.click(expiredChip);
    expect(screen.getByText('4x4 Gauze')).toBeInTheDocument();
    expect(screen.getByText('Jump bag')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /3 tracked/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('loads the selected apparatus and groups items by compartment', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    expect(mockGetApparatusInventory).toHaveBeenCalledWith('app-1');
    expect(screen.getByText('Front Bumper')).toBeInTheDocument();
  });

  it('reports an item used with the note the member typed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    await user.click(screen.getByRole('button', { name: /Used/ }));
    // Exact: the dialog appends "(optional)" itself, and the label once
    // carried its own, so it read "Note (optional) (optional)".
    await user.type(await screen.findByLabelText('Note (optional)'), 'used two on a call');
    await user.click(screen.getByRole('button', { name: 'Report used' }));

    await waitFor(() => {
      expect(mockReportItemUsed).toHaveBeenCalledWith('ti-1', 'used two on a call', undefined, 'app-1');
    });
    // Reloaded so the row shows the report that was just filed.
    expect(mockGetApparatusInventory).toHaveBeenCalledTimes(2);
  });

  it('shows who reported a standing restock and offers to withdraw it', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          restockNeeded: true,
          restockNote: 'used two',
          restockReportedByName: 'Dana Reed',
        }),
      ])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    expect(screen.getByText('Needs restock')).toBeInTheDocument();
    expect(screen.getByText(/Dana Reed/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Undo/ }));
    await waitFor(() => {
      expect(mockClearItemRestock).toHaveBeenCalledWith('ti-1', 'app-1');
    });
  });

  it('swaps a ready lot onto the truck', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          inventoryItemId: 'inv-1',
          readyStock: 6,
          readyLots: [{ id: 'lot-1', lotNumber: 'LOT-A', quantity: 6, expirationDate: '2027-03-01' }],
        }),
      ])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    await user.click(screen.getByRole('button', { name: /Swap/ }));
    await user.click(await screen.findByRole('button', { name: /Swap in/ }));

    await waitFor(() => {
      // An uncounted bracket takes one unit — the default that covers
      // everything that is not a multi-unit position.
      expect(mockSwapItemLot).toHaveBeenCalledWith('ti-1', 'lot-1', 1, undefined, 'app-1');
    });
  });

  it('points a member at reporting it when no stock is on hand', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([makeItem({ inventoryItemId: 'inv-1', readyStock: 0, readyLots: [] })])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    await user.click(screen.getByRole('button', { name: /Swap/ }));
    expect(await screen.findByText(/No in-date stock on hand/)).toBeInTheDocument();
    expect(mockSwapItemLot).not.toHaveBeenCalled();
  });

  it('records one used when a counted item is decremented', async () => {
    mockGetApparatusInventory.mockResolvedValue(inventory([makeItem({ targetQuantity: 4, quantityOnTruck: 4 })]));
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    expect(screen.getByText('4 of 4 aboard')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Record one 4x4 Gauze used/ }));

    // Down is consumption, so it files the report as well as moving the count.
    await waitFor(() => {
      expect(mockReportItemUsed).toHaveBeenCalledWith('ti-1', undefined, 1, 'app-1');
    });
    expect(mockSetItemQuantity).not.toHaveBeenCalled();
  });

  it('records a hand restock when a counted item is incremented', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([makeItem({ targetQuantity: 4, quantityOnTruck: 2, isShort: true })])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    await user.click(screen.getByRole('button', { name: /Add one 4x4 Gauze to the truck/ }));

    // Up is a recount, not a consumption — it must not file a report.
    await waitFor(() => {
      expect(mockSetItemQuantity).toHaveBeenCalledWith('ti-1', 3, 'app-1');
    });
    expect(mockReportItemUsed).not.toHaveBeenCalled();
  });

  it('will not decrement a position already at zero', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([makeItem({ targetQuantity: 4, quantityOnTruck: 0, isShort: true })])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    expect(screen.getByRole('button', { name: /Record one 4x4 Gauze used/ })).toBeDisabled();
  });

  it('shows a shortfall even with no report behind it', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([makeItem({ targetQuantity: 4, quantityOnTruck: 2, isShort: true, restockNeeded: false })])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    expect(screen.getByText('Short')).toBeInTheDocument();
    expect(screen.getByText('2 of 4 aboard')).toBeInTheDocument();
  });

  it('defaults a restock to the size of the shortfall', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          inventoryItemId: 'inv-1',
          targetQuantity: 4,
          quantityOnTruck: 1,
          isShort: true,
          readyStock: 12,
          readyLots: [{ id: 'lot-1', lotNumber: 'LOT-A', quantity: 12 }],
        }),
      ])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    await user.click(screen.getByRole('button', { name: /Swap/ }));
    // Filling the gap is what the member came for; it should need no arithmetic.
    expect(await screen.findByLabelText(/How many to put on the truck/)).toHaveValue(3);

    await user.click(screen.getByRole('button', { name: /Swap in/ }));
    await waitFor(() => {
      expect(mockSwapItemLot).toHaveBeenCalledWith('ti-1', 'lot-1', 3, undefined, 'app-1');
    });
  });

  it('will not draw more than a lot holds', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          inventoryItemId: 'inv-1',
          targetQuantity: 10,
          quantityOnTruck: 0,
          isShort: true,
          readyStock: 2,
          readyLots: [{ id: 'lot-1', lotNumber: 'LOT-A', quantity: 2 }],
        }),
      ])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    await user.click(screen.getByRole('button', { name: /Swap/ }));
    // Defaulted to the shortfall of 10, but the lot only has 2.
    expect(await screen.findByRole('button', { name: /Swap in/ })).toBeDisabled();
  });

  it('opens the lots aboard instead of a bare stepper', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          itemName: 'Epinephrine',
          targetQuantity: 2,
          quantityOnTruck: 2,
          deployedLots: [
            { id: 'dl-1', lotNumber: 'LOT-A', expirationDate: '2026-11-30', quantity: 1, isExpired: false },
            { id: 'dl-2', lotNumber: 'LOT-B', expirationDate: '2027-06-30', quantity: 1, isExpired: false },
          ],
        }),
      ])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await screen.findByRole('option', { name: /E-1/ });
    await user.selectOptions(screen.getByLabelText('Apparatus'), 'app-1');
    await screen.findByText('Epinephrine');

    // Two units with two dates cannot be moved by one +/-, so the position
    // shows its lots rather than a stepper.
    expect(screen.queryByRole('button', { name: /Record one/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /2 lots/ }));
    expect(await screen.findByText('LOT-A')).toBeInTheDocument();
    expect(screen.getByText('LOT-B')).toBeInTheDocument();
    expect(mockGetItemDeployedLots).toHaveBeenCalledWith('ti-1', 'app-1');
  });

  it('takes a lot off the truck entirely', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          targetQuantity: 2,
          deployedLots: [
            { id: 'dl-1', lotNumber: 'LOT-A', expirationDate: '2026-11-30', quantity: 1, isExpired: true },
          ],
        }),
      ])
    );
    // The sheet loads its own payload, so it must match the single expired lot.
    mockGetItemDeployedLots.mockResolvedValue({
      templateItemId: 'ti-1',
      itemName: '4x4 Gauze',
      targetQuantity: 2,
      quantityOnTruck: 1,
      isShort: true,
      lots: [{ id: 'dl-1', lotNumber: 'LOT-A', expirationDate: '2026-11-30', quantity: 1, isExpired: true }],
    });
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    await user.click(screen.getByRole('button', { name: /1 lot/ }));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));

    // Zero is removal: a lot counted to nothing must stop contributing its
    // date to the position's soonest-expiry reading.
    await waitFor(() => {
      expect(mockUpdateDeployedLot).toHaveBeenCalledWith('ti-1', 'dl-1', { quantity: 0 }, 'app-1');
    });
  });

  it('corrects one lot\u2019s date so the record matches the box', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          targetQuantity: 2,
          deployedLots: [
            { id: 'dl-1', lotNumber: 'LOT-A', expirationDate: '2026-11-30', quantity: 1, isExpired: false },
          ],
        }),
      ])
    );
    mockGetItemDeployedLots.mockResolvedValue({
      templateItemId: 'ti-1',
      itemName: '4x4 Gauze',
      targetQuantity: 2,
      quantityOnTruck: 1,
      isShort: true,
      lots: [{ id: 'dl-1', lotNumber: 'LOT-A', expirationDate: '2026-11-30', quantity: 1, isExpired: false }],
    });
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    await user.click(screen.getByRole('button', { name: /1 lot/ }));
    await user.click(await screen.findByRole('button', { name: /Correct/ }));

    const dateField = screen.getByLabelText('Expiration');
    await user.clear(dateField);
    await user.type(dateField, '2028-03-31');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    // The untouched lot number is omitted: unchanged metadata stays out of
    // the payload so a submit-only member's correction is not rejected by
    // the metadata-change permission gate.
    await waitFor(() => {
      expect(mockUpdateDeployedLot).toHaveBeenCalledWith(
        'ti-1',
        'dl-1',
        {
          quantity: 1,
          expirationDate: '2028-03-31',
        },
        'app-1'
      );
    });
  });

  it('hides Undo and disables Swap for members without stock permissions', async () => {
    mockCheckPermission.mockReturnValue(false);
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          inventoryItemId: 'inv-1',
          readyStock: 6,
          restockNeeded: true,
          restockNote: 'used two',
          restockReportedByName: 'Dana Reed',
          readyLots: [{ id: 'lot-1', lotNumber: 'LOT-A', quantity: 6, expirationDate: '2027-03-01' }],
        }),
      ])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    // The restock report stays visible so the crew knows it's standing,
    // but withdrawing it is a manager's call.
    expect(screen.getByText('Needs restock')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Undo/ })).not.toBeInTheDocument();
    const swapButton = screen.getByRole('button', { name: /Swap/ });
    expect(swapButton).toBeDisabled();
  });

  // The server lets a member who submits checks fill a shortfall, and refuses
  // more than that. The button was off for them on every item.
  it('lets a check submitter refill a short item, up to the shortfall', async () => {
    mockCheckPermission.mockImplementation((permission) => permission === 'inventory.check_submit');
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          inventoryItemId: 'inv-1',
          targetQuantity: 4,
          quantityOnTruck: 2,
          isShort: true,
          readyStock: 12,
          readyLots: [{ id: 'lot-1', lotNumber: 'LOT-A', quantity: 12 }],
        }),
      ])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    await user.click(screen.getByRole('button', { name: /Swap/ }));
    const quantity = await screen.findByLabelText(/How many to put on the truck/);
    fireEvent.change(quantity, { target: { value: '9' } });
    expect(quantity).toHaveValue(2);
    await user.click(screen.getByRole('button', { name: /Swap in/ }));
    await waitFor(() => {
      expect(mockSwapItemLot).toHaveBeenCalledWith('ti-1', 'lot-1', 2, undefined, 'app-1');
    });
  });

  it('keeps Swap off for a check submitter when nothing is short', async () => {
    mockCheckPermission.mockImplementation((permission) => permission === 'inventory.check_submit');
    mockGetApparatusInventory.mockResolvedValue(
      inventory([makeItem({ inventoryItemId: 'inv-1', targetQuantity: 4, quantityOnTruck: 4 })])
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    expect(screen.getByRole('button', { name: /Swap/ })).toBeDisabled();
  });

  it('offers no swap for an item that is not linked to inventory', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await selectApparatus(user);

    expect(screen.queryByRole('button', { name: /Swap/ })).not.toBeInTheDocument();
  });
});

describe('ApparatusInventoryPage — failed and overtaken loads', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/scheduling/apparatus-inventory');
    mockCheckPermission.mockReturnValue(true);
    mockGetApparatusOptions.mockReset();
    mockGetApparatusOptions.mockResolvedValue({
      options: [
        { id: 'app-1', name: 'Engine 1', unit_number: 'E-1', apparatus_type: 'engine', source: 'apparatus' },
        { id: 'app-2', name: 'Medic 2', unit_number: 'M-2', apparatus_type: 'ambulance', source: 'apparatus' },
      ],
      source: 'apparatus',
    });
    mockGetApparatusInventory.mockReset();
    mockGetApparatusInventory.mockResolvedValue(inventory([makeItem()]));
  });

  it('says the load failed rather than showing nothing, and retries', async () => {
    mockGetApparatusInventory.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await screen.findByRole('option', { name: /E-1/ });
    await user.selectOptions(screen.getByLabelText('Apparatus'), 'app-1');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('boom');
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('4x4 Gauze')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it("never shows the first rig's items under the rig picked after it", async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    mockGetApparatusInventory.mockImplementation((id: string) =>
      id === 'app-1'
        ? new Promise((resolve) => {
            releaseFirst = resolve;
          })
        : Promise.resolve({
            apparatusId: 'app-2',
            apparatusName: 'Medic 2',
            compartments: [
              { compartmentId: 'c-2', compartmentName: 'Jump bag', items: [makeItem({ itemName: 'Epinephrine' })] },
            ],
          })
    );
    const user = userEvent.setup();
    renderWithRouter(<ApparatusInventoryPage />);
    await screen.findByRole('option', { name: /M-2/ });
    await user.selectOptions(screen.getByLabelText('Apparatus'), 'app-1');
    await user.selectOptions(screen.getByLabelText('Apparatus'), 'app-2');
    expect(await screen.findByText('Epinephrine')).toBeInTheDocument();

    await act(async () => {
      releaseFirst(inventory([makeItem()]));
      await Promise.resolve();
    });
    expect(screen.queryByText('4x4 Gauze')).not.toBeInTheDocument();
    expect(screen.getByText('Epinephrine')).toBeInTheDocument();
  });

  it('keeps the list on screen while a count change is saved', async () => {
    mockGetApparatusInventory.mockResolvedValue(inventory([makeItem({ targetQuantity: 4, quantityOnTruck: 4 })]));
    renderWithRouter(<ApparatusInventoryPage apparatusId="app-1" />);
    const remove = await screen.findByRole('button', { name: 'Record one 4x4 Gauze used' });
    let finish: (value: unknown) => void = () => undefined;
    mockGetApparatusInventory.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));

    await userEvent.setup().click(remove);
    await waitFor(() => expect(mockGetApparatusInventory).toHaveBeenCalledTimes(2));

    expect(screen.getByText('4x4 Gauze')).toBeInTheDocument();
    await act(async () => {
      finish(inventory([makeItem({ targetQuantity: 4, quantityOnTruck: 3 })]));
      await Promise.resolve();
    });
    expect(screen.getByText('3 of 4 aboard')).toBeInTheDocument();
  });

  it('does not offer a shelf lot that has expired', async () => {
    mockGetApparatusInventory.mockResolvedValue(
      inventory([
        makeItem({
          inventoryItemId: 'inv-1',
          readyStock: 6,
          readyLots: [
            { id: 'old', lotNumber: 'LOT-OLD', quantity: 3, expirationDate: '2020-01-01', isExpired: true },
            { id: 'new', lotNumber: 'LOT-NEW', quantity: 6, expirationDate: '2099-01-01', isExpired: false },
          ],
        }),
      ])
    );
    renderWithRouter(<ApparatusInventoryPage apparatusId="app-1" />);
    await userEvent.setup().click(await screen.findByRole('button', { name: /Swap/ }));

    const dialog = within(screen.getByRole('dialog', { name: 'Put ready stock on the truck' }));
    expect(dialog.getByText('LOT-NEW')).toBeInTheDocument();
    expect(dialog.queryByText('LOT-OLD')).not.toBeInTheDocument();
  });
});
