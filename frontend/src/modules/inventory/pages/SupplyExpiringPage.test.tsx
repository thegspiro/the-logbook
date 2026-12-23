/**
 * The supply worklist is readable on `inventory.check_view` — the hub card
 * offers it on that grant deliberately, because knowing what is about to
 * expire is the checklist officer's business, and
 * `GET /equipment-check/supply/expiring-items` accepts it.
 *
 * Adding replacement stock is not: `POST /inventory/items/{id}/lots` requires
 * `inventory.manage`. The page rendered "Add stock" unconditionally, so a
 * check_view holder — reached here from the hub card, or from the ungated
 * links on the fleet board and the apparatus detail page — got a 403 from a
 * button the page had just offered them.
 *
 * Disabled rather than hidden, matching the Swap control on
 * ApparatusInventoryPage, which is the same manage-gated stock write.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockCheckPermission = vi.fn();

vi.mock('../../../stores/authStore', () => ({
  // The page reads the store through a selector, so the mock has to support
  // both shapes rather than only the destructured one.
  useAuthStore: (selector?: (s: unknown) => unknown) => {
    const state = { checkPermission: (...a: unknown[]) => mockCheckPermission(...a) as boolean };
    return selector ? selector(state) : state;
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const mockGetSupplyExpiringItems = vi.fn();
vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getSupplyExpiringItems: (...a: unknown[]) => mockGetSupplyExpiringItems(...a) as unknown,
  },
}));

const mockAddItemLot = vi.fn();
const mockGetExpiringLots = vi.fn();
vi.mock('../../../services/inventoryService', () => ({
  inventoryService: {
    addItemLot: (...a: unknown[]) => mockAddItemLot(...a) as unknown,
    getExpiringLots: (...a: unknown[]) => mockGetExpiringLots(...a) as unknown,
  },
}));

import SupplyExpiringPage from './SupplyExpiringPage';

const item = {
  templateItemId: 'ti-1',
  itemName: 'Epinephrine 1mg',
  apparatusName: 'Medic 1',
  inventoryItemId: 'inv-1',
  isExpired: false,
  readyStock: 0,
  readyLots: [],
};

const renderPage = async () => {
  renderWithRouter(<SupplyExpiringPage />);
  expect(await screen.findByText('Epinephrine 1mg')).toBeInTheDocument();
};

describe('SupplyExpiringPage — stock room lots', () => {
  const lot = { inventory_item_id: 'inv-1', quantity: 2, lot_number: 'A1' };

  beforeEach(() => {
    mockGetSupplyExpiringItems.mockReset();
    mockGetSupplyExpiringItems.mockResolvedValue({ items: [] });
    mockGetExpiringLots.mockReset();
    mockGetExpiringLots.mockResolvedValue([
      { ...lot, id: 'l-1', item_name: 'Glow Stick', days_until_expiration: -1, recalled: false },
      { ...lot, id: 'l-2', item_name: 'Cannula', days_until_expiration: 300, recalled: true },
    ]);
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
  });

  it('lists expired and expiring lots, with recalled ones apart', async () => {
    renderWithRouter(<SupplyExpiringPage />);

    const expiring = await screen.findByRole('region', { name: /expired or expiring \(1\)/ });
    expect(expiring).toHaveTextContent('Glow Stick');
    expect(expiring).toHaveTextContent('Expired');
    expect(expiring).not.toHaveTextContent('Cannula');
    expect(screen.getByRole('region', { name: /recalled \(1\)/ })).toHaveTextContent('Cannula');
  });

  it('says when the lots failed to load', async () => {
    mockGetExpiringLots.mockRejectedValue(new Error('Lots are down'));
    renderWithRouter(<SupplyExpiringPage />);

    expect(await screen.findByText('Lots are down')).toBeInTheDocument();
    expect(screen.queryByText(/No lots on the shelf/)).not.toBeInTheDocument();
  });

  it('asks for nothing the viewer may not read', async () => {
    mockCheckPermission.mockImplementation((p: string) => p === 'inventory.check_view');
    renderWithRouter(<SupplyExpiringPage />);

    expect(await screen.findByText(/Nothing on the trucks expires/)).toBeInTheDocument();
    expect(mockGetExpiringLots).not.toHaveBeenCalled();
  });
});

describe('SupplyExpiringPage — Add stock', () => {
  beforeEach(() => {
    mockGetSupplyExpiringItems.mockReset();
    mockGetSupplyExpiringItems.mockResolvedValue({ items: [item] });
    mockAddItemLot.mockReset();
    mockAddItemLot.mockResolvedValue({});
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(false);
  });

  describe('with inventory.check_view only', () => {
    beforeEach(() => {
      // The grant that opens the page, and nothing more.
      mockCheckPermission.mockImplementation((p: string) => p === 'inventory.check_view');
    });

    it('still shows the worklist', async () => {
      await renderPage();
      expect(screen.getByText('Medic 1')).toBeInTheDocument();
    });

    it('offers Add stock as disabled, naming who does it', async () => {
      await renderPage();
      const button = screen.getByRole('button', { name: /add stock/i });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('title', 'Replacement stock is added by the quartermaster');
    });

    it('never reaches the manage-gated write', async () => {
      await renderPage();
      const button = screen.getByRole('button', { name: /add stock/i });
      await userEvent.click(button);
      // The panel does not open, and nothing is sent — the tap cannot end in
      // a 403. Anchored on the panel's heading: this modal carries no
      // `role="dialog"`, so querying for that role would pass whether or not
      // the panel rendered.
      expect(screen.queryByRole('heading', { name: 'Add ready stock' })).not.toBeInTheDocument();
      expect(mockAddItemLot).not.toHaveBeenCalled();
    });
  });

  describe('with inventory.manage', () => {
    beforeEach(() => {
      mockCheckPermission.mockImplementation((p: string) => p === 'inventory.manage');
    });

    it('offers Add stock as an enabled control with no explanatory title', async () => {
      await renderPage();
      const button = screen.getByRole('button', { name: /add stock/i });
      expect(button).toBeEnabled();
      expect(button).not.toHaveAttribute('title');
    });

    it('asks before closing the form throws a typed lot away', async () => {
      await renderPage();
      await userEvent.click(screen.getByRole('button', { name: /add stock/i }));
      await userEvent.type(screen.getByLabelText('Lot Number'), 'L-9');
      await userEvent.click(screen.getByRole('button', { name: 'Close' }));

      expect(await screen.findByRole('button', { name: /discard/i })).toBeInTheDocument();
      expect(screen.getByLabelText('Lot Number')).toHaveValue('L-9');
    });

    it('opens the add-stock form on click', async () => {
      await renderPage();
      await userEvent.click(screen.getByRole('button', { name: /add stock/i }));
      // Anchored on the panel heading rather than its submit button, which
      // shares its label with the row control that opened it.
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Add ready stock' })).toBeInTheDocument();
      });
    });
  });
});

describe('SupplyExpiringPage — phone layout', () => {
  const lot = (id: string, lotNumber: string, quantity: number, isExpired = false) => ({
    id,
    lotNumber,
    quantity,
    expirationDate: '2027-04-01',
    isExpired,
  });
  const expiredItem = {
    ...item,
    templateItemId: 'a',
    itemName: 'Epinephrine 1mg',
    apparatusName: 'Medic 1',
    lotNumber: 'L-OLD',
    expirationDate: '2026-10-14',
    daysUntilExpiration: -3,
    isExpired: true,
    readyStock: 3,
    readyLots: [lot('l1', 'L-NEW', 3), lot('l2', 'L-GONE', 1, true)],
  };
  const worklist = [
    expiredItem,
    { ...item, templateItemId: 'b', itemName: 'Burn sheets', apparatusName: 'Engine 2', restockNeeded: true },
    { ...item, templateItemId: 'c', itemName: 'Road flares', apparatusName: 'Medic 1', daysUntilExpiration: 20 },
  ];

  beforeEach(() => {
    mockGetSupplyExpiringItems.mockReset();
    mockGetSupplyExpiringItems.mockResolvedValue({ items: worklist });
    mockCheckPermission.mockReset();
    mockCheckPermission.mockImplementation((p: string) => p === 'inventory.manage');
  });

  // The counts are the filters, so a chip's number and the list it opens are
  // one predicate and cannot disagree.
  it('counts each filter on its own chip and leaves out one with nothing behind it', async () => {
    await renderPage();
    const chips = within(screen.getByRole('group', { name: 'Filter items' }));
    expect(chips.getByRole('button', { name: 'All 3' })).toBeInTheDocument();
    expect(chips.getByRole('button', { name: 'Needs restock 2' })).toBeInTheDocument();
    expect(chips.getByRole('button', { name: 'Used or short 1' })).toBeInTheDocument();
    expect(chips.getByRole('button', { name: 'Expired 1' })).toBeInTheDocument();

    mockGetSupplyExpiringItems.mockResolvedValue({ items: [worklist[2]] });
    await userEvent.click(screen.getByRole('button', { name: '60d' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^Expired/ })).not.toBeInTheDocument();
    });
  });

  it('narrows to a chip, and a second tap clears it', async () => {
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Used or short 1' }));
    expect(screen.getByText('Burn sheets')).toBeInTheDocument();
    expect(screen.queryByText('Road flares')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Used or short 1' }));
    expect(screen.getByText('Road flares')).toBeInTheDocument();
  });

  it('groups by apparatus under a heading per rig', async () => {
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'By apparatus' }));

    // Level 3: the page's own title is the level-2 heading now that it sits
    // under Inventory Administration's header, and the rigs sit under it.
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Engine 2 · 1 item',
      'Medic 1 · 2 items',
    ]);
    const medic = screen.getByRole('region', { name: 'Medic 1' });
    expect(within(medic).getByText('Epinephrine 1mg')).toBeInTheDocument();
    expect(within(medic).getByText('Road flares')).toBeInTheDocument();
  });

  it('keeps the ready lots behind a toggle', async () => {
    await renderPage();
    expect(screen.queryByText(/L-NEW/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /2 lots/ }));
    expect(screen.getByText(/L-NEW · 3×/)).toBeInTheDocument();
    expect(screen.getByText(/L-GONE · 1×.*expired/)).toBeInTheDocument();
  });

  it('does not call a position with no inventory link out of stock', async () => {
    mockGetSupplyExpiringItems.mockResolvedValue({
      items: [{ ...expiredItem, inventoryItemId: null, readyLots: [], readyStock: 0 }],
    });
    await renderPage();

    expect(screen.getByText('Stock not known')).toBeInTheDocument();
    expect(screen.queryByText('No stock')).not.toBeInTheDocument();
  });

  it('shows what is on the truck now when adding stock', async () => {
    mockGetSupplyExpiringItems.mockResolvedValue({ items: [expiredItem] });
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /add stock/i }));

    const sheet = screen.getByRole('dialog', { name: 'Add ready stock' });
    expect(within(sheet).getByText(/Medic 1 · lot L-OLD · expired Oct 14, 2026/)).toBeInTheDocument();
    expect(within(sheet).getByLabelText('Quantity')).toHaveValue(1);
  });
});

describe('SupplyExpiringPage — load failures and stale windows', () => {
  beforeEach(() => {
    mockGetSupplyExpiringItems.mockReset();
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
  });

  it('says the worklist failed to load, rather than that nothing expires, and retries', async () => {
    mockGetSupplyExpiringItems.mockRejectedValueOnce(new Error('boom'));
    mockGetSupplyExpiringItems.mockResolvedValue({ items: [item] });
    renderWithRouter(<SupplyExpiringPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('boom');
    expect(screen.queryByText(/Nothing on the trucks expires/)).not.toBeInTheDocument();

    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Epinephrine 1mg')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('drops a slower response for an earlier window', async () => {
    let release30: (v: unknown) => void = () => {};
    mockGetSupplyExpiringItems.mockImplementation((days: number) =>
      days === 30
        ? new Promise((resolve) => {
            release30 = resolve;
          })
        : Promise.resolve({ items: [{ ...item, templateItemId: 'n', itemName: 'Ninety-day item' }] })
    );
    renderWithRouter(<SupplyExpiringPage />);
    await userEvent.click(screen.getByRole('button', { name: '90d' }));
    expect(await screen.findByText('Ninety-day item')).toBeInTheDocument();

    release30({ items: [{ ...item, itemName: 'Thirty-day item' }] });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText('Thirty-day item')).not.toBeInTheDocument();
    expect(screen.getByText('Ninety-day item')).toBeInTheDocument();
  });
});

describe('SupplyExpiringPage — a checklist several trucks share', () => {
  it('opens the lots of one truck only', async () => {
    mockCheckPermission.mockReturnValue(true);
    const readyLots = [{ id: 'l1', lotNumber: 'A-1', quantity: 2, expirationDate: '2027-04-01', isExpired: false }];
    mockGetSupplyExpiringItems.mockReset();
    mockGetSupplyExpiringItems.mockResolvedValue({
      items: [
        { ...item, apparatusId: 'e1', apparatusName: 'Engine 1', readyStock: 2, readyLots },
        { ...item, apparatusId: 'e2', apparatusName: 'Engine 2', readyStock: 2, readyLots },
      ],
    });
    renderWithRouter(<SupplyExpiringPage />);
    const toggles = await screen.findAllByRole('button', { name: /1 lot/ });
    await userEvent.click(toggles[0] as HTMLElement);
    expect(toggles.map((t) => t.getAttribute('aria-expanded'))).toEqual(['true', 'false']);
  });
});
