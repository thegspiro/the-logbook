import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';
import type { InventoryLot } from '@/services/eventServices';

const mockGetItemLots = vi.fn();
const mockGetItemDeployments = vi.fn();
const mockDeleteItemLot = vi.fn();
const mockUpdateItemLot = vi.fn();
const mockToastError = vi.fn();

vi.mock('@/services/inventoryService', () => ({
  inventoryService: {
    getItemLots: (...a: unknown[]) => mockGetItemLots(...a) as unknown,
    addItemLot: vi.fn(),
    updateLot: vi.fn(),
    deleteLot: vi.fn(),
    deleteItemLot: (...a: unknown[]) => mockDeleteItemLot(...a) as unknown,
    updateItemLot: (...a: unknown[]) => mockUpdateItemLot(...a) as unknown,
  },
}));
vi.mock('../services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getItemDeployments: (...a: unknown[]) => mockGetItemDeployments(...a) as unknown,
  },
}));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: (...a: unknown[]): void => {
      mockToastError(...a);
    },
  },
}));

import StockLotsPanel from './StockLotsPanel';

const lot = (over: Partial<InventoryLot>): InventoryLot =>
  ({
    id: 'lot',
    inventory_item_id: 'item-1',
    organization_id: 'org-1',
    lot_number: 'L',
    expiration_date: null,
    quantity: 1,
    ...over,
  }) as InventoryLot;

describe('StockLotsPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-29T12:00:00Z'));
    mockGetItemLots.mockReset();
    mockGetItemLots.mockResolvedValue([
      lot({ id: 'b', lot_number: 'TQ-B', expiration_date: '2026-09-01', quantity: 2 }),
      lot({ id: 'a', lot_number: 'TQ-A', expiration_date: '2026-10-10', quantity: 3 }),
    ]);
    mockGetItemDeployments.mockReset();
    mockGetItemDeployments.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('has nothing to take from an empty lot', async () => {
    mockGetItemLots.mockResolvedValue([lot({ id: 'e', lot_number: 'TQ-E', quantity: 0 })]);
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage />);
    expect(await screen.findByRole('button', { name: 'Decrease lot TQ-E' })).toBeDisabled();
  });

  // An expired lot is not stock anyone can use: the server skips it when it
  // issues or swaps, and Medical Supplies reports 3 on hand for these lots.
  // The panel called all five "ready".
  it('does not count an expired lot as ready stock', async () => {
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage={false} />);
    const summary = await screen.findByText(/ready unit/);
    expect(summary).toHaveTextContent('3 ready units across 1 lot · 2 expired');
  });

  it('does not count a recalled lot as ready stock', async () => {
    mockGetItemLots.mockResolvedValue([
      lot({ id: 'r', lot_number: 'TQ-R', expiration_date: '2027-01-01', quantity: 4, recalled: true }),
      lot({ id: 'a', lot_number: 'TQ-A', expiration_date: '2026-10-10', quantity: 3 }),
    ]);
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage={false} />);
    expect(await screen.findByText(/ready unit/)).toHaveTextContent('3 ready units across 1 lot · 4 recalled');
    expect(screen.getByText('Recalled')).toBeInTheDocument();
  });

  // Every lot's controls read "Decrease quantity", "Increase quantity" and
  // "Delete lot", with nothing saying which lot they act on.
  it('names each lot on its own controls', async () => {
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage />);
    expect(await screen.findByRole('button', { name: 'Delete lot TQ-B' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decrease lot TQ-A' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Increase lot TQ-A' })).toBeInTheDocument();
  });
});

describe('StockLotsPanel deleting a lot received against a reorder', () => {
  const refusal =
    'This lot was received against reorder "Gloves" (PO PO-77), so it cannot be deleted. Adjust its quantity to 0 instead.';

  beforeEach(() => {
    mockGetItemLots.mockReset();
    mockGetItemLots.mockResolvedValue([lot({ id: 'r', lot_number: 'RX-1', quantity: 0 })]);
    mockGetItemDeployments.mockReset();
    mockGetItemDeployments.mockResolvedValue([]);
    mockDeleteItemLot.mockReset();
    mockDeleteItemLot.mockRejectedValue({ response: { status: 409, data: { detail: refusal } } });
    mockToastError.mockReset();
  });

  it('asks for the count to be set to 0 before deleting a lot that holds units', async () => {
    mockGetItemLots.mockResolvedValue([lot({ id: 'h', lot_number: 'HX-1', quantity: 3 })]);
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Delete lot HX-1' }));

    expect(mockToastError).toHaveBeenCalledWith(
      'This lot still holds units. Set its quantity to 0 before deleting it.'
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockDeleteItemLot).not.toHaveBeenCalled();
  });

  it("shows the server's reason and keeps the lot", async () => {
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Delete lot RX-1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(refusal));
    expect(mockDeleteItemLot).toHaveBeenCalledWith('r');
    expect(screen.getByRole('button', { name: 'Delete lot RX-1' })).toBeInTheDocument();
  });
});

// INV2-7: the quantity was computed inside the setLots updater and read
// straight after. React 19 runs an updater eagerly only when nothing else is
// queued, so from the second press on `target` was still null and the PATCH
// was never sent: the screen counted down while the server kept the first
// value, and a reload put it back.
describe('StockLotsPanel adjusting a lot quantity', () => {
  beforeEach(() => {
    mockGetItemLots.mockReset();
    mockGetItemLots.mockResolvedValue([lot({ id: 'a', lot_number: 'TQ-A', quantity: 5 })]);
    mockGetItemDeployments.mockReset();
    mockGetItemDeployments.mockResolvedValue([]);
    mockUpdateItemLot.mockReset();
    mockUpdateItemLot.mockResolvedValue({});
  });

  it('saves every press, not only the first', async () => {
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage />);
    const decrease = await screen.findByRole('button', { name: 'Decrease lot TQ-A' });

    for (const expected of [4, 3, 2]) {
      fireEvent.click(decrease);
      await waitFor(() =>
        expect(mockUpdateItemLot).toHaveBeenLastCalledWith('a', { quantity: expected, expected_quantity: expected + 1 })
      );
    }

    expect(mockUpdateItemLot).toHaveBeenCalledTimes(3);
  });

  it('sends rapid presses in order, each from the one before', async () => {
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage />);
    const increase = await screen.findByRole('button', { name: 'Increase lot TQ-A' });

    fireEvent.click(increase);
    fireEvent.click(increase);
    fireEvent.click(increase);

    await waitFor(() => expect(mockUpdateItemLot).toHaveBeenCalledTimes(3));
    expect(mockUpdateItemLot.mock.calls.map((call) => (call[1] as { quantity: number }).quantity)).toEqual([6, 7, 8]);
    // Each names the count the press before it set, or the server would refuse
    // the second press as stale.
    expect(
      mockUpdateItemLot.mock.calls.map((call) => (call[1] as { expected_quantity: number }).expected_quantity)
    ).toEqual([5, 6, 7]);
  });

  // INV2-11: a crew drew three units after the panel loaded.
  it('shows the current count when the lot changed underneath', async () => {
    const stale = "This lot's quantity changed to 2 while you were editing. Nothing was saved.";
    mockToastError.mockReset();
    mockUpdateItemLot.mockRejectedValue({ response: { status: 409, data: { detail: stale } } });
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage />);
    const increase = await screen.findByRole('button', { name: 'Increase lot TQ-A' });
    mockGetItemLots.mockResolvedValue([lot({ id: 'a', lot_number: 'TQ-A', quantity: 2 })]);

    fireEvent.click(increase);

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(stale));
    expect(await screen.findByText(/ready unit/)).toHaveTextContent('2 ready units');
    expect(mockGetItemLots).toHaveBeenLastCalledWith('item-1', { fresh: true });
  });

  // The +/- buttons are on screen from the commit that renders the lots, but
  // the ref a press reads was filled by a passive effect, which React runs in
  // a later task. A press in between found no lot and was dropped without a
  // word. A loaded CI runner widened the gap enough to fail the test above.
  // The MutationObserver presses in the microtask after the commit, before
  // any scheduled task, which is the earliest a person's tap could land.
  it('saves a press made as soon as the lots appear', async () => {
    const pressed = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        const decrease = screen.queryByRole('button', { name: 'Decrease lot TQ-A' });
        if (!decrease) return;
        observer.disconnect();
        fireEvent.click(decrease);
        resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage />);

    await pressed;

    await waitFor(() => expect(mockUpdateItemLot).toHaveBeenCalledWith('a', { quantity: 4, expected_quantity: 5 }));
  });

  it('says the lots could not be loaded instead of that there are none', async () => {
    mockGetItemLots.mockRejectedValueOnce(new Error('Server error'));
    renderWithRouter(<StockLotsPanel itemId="item-1" canManage={false} />);
    expect(await screen.findByText('The stock lots could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText(/No ready stock yet/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/ready unit/)).toBeInTheDocument();
  });
});
