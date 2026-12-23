import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPut = vi.fn();
const mockDelete = vi.fn();

vi.mock('../../../utils/createApiClient', () => ({
  createApiClient: () => ({
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    post: (...args: unknown[]) => mockPost(...args) as unknown,
    put: (...args: unknown[]) => mockPut(...args) as unknown,
    patch: vi.fn(),
    delete: (...args: unknown[]) => mockDelete(...args) as unknown,
  }),
}));

import { equipmentCheckService } from './equipmentCheckApi';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('schedulingService supply + swap', () => {
  it('getSupplyExpiringItems GETs with days_ahead and returns the overview', async () => {
    const overview = { daysAhead: 30, total: 1, items: [] };
    mockGet.mockResolvedValueOnce({ data: overview });

    const result = await equipmentCheckService.getSupplyExpiringItems(30);

    expect(mockGet).toHaveBeenCalledWith('/equipment-checks/supply/expiring-items', {
      params: { days_ahead: 30 },
    });
    expect(result).toEqual(overview);
  });

  it('getSupplyExpiringItems defaults days_ahead to 30', async () => {
    mockGet.mockResolvedValueOnce({ data: { daysAhead: 30, total: 0, items: [] } });

    await equipmentCheckService.getSupplyExpiringItems();

    expect(mockGet).toHaveBeenCalledWith('/equipment-checks/supply/expiring-items', {
      params: { days_ahead: 30 },
    });
  });

  it('swapItemLot POSTs the lot id to the item swap endpoint', async () => {
    const res = { templateItemId: 'ti1', lotNumber: 'LOT-9', remainingQuantity: 4 };
    mockPost.mockResolvedValueOnce({ data: res });

    const result = await equipmentCheckService.swapItemLot('ti1', 'lot-9');

    // Defaults to a single unit, which is the whole story for a bracket that
    // holds one; a counted position passes its shortfall instead.
    expect(mockPost).toHaveBeenCalledWith(
      '/equipment-checks/items/ti1/swap',
      {
        inventory_lot_id: 'lot-9',
        quantity: 1,
      },
      undefined
    );
    expect(result).toEqual(res);
  });

  it('swapItemLot carries a multi-unit restock through', async () => {
    mockPost.mockResolvedValueOnce({ data: { templateItemId: 'ti1', remainingQuantity: 7 } });

    await equipmentCheckService.swapItemLot('ti1', 'lot-9', 3);

    expect(mockPost).toHaveBeenCalledWith(
      '/equipment-checks/items/ti1/swap',
      {
        inventory_lot_id: 'lot-9',
        quantity: 3,
      },
      undefined
    );
  });
});

// A checklist several trucks share keeps counts for each one, and the server
// refuses a change to one that does not say which truck it is about.
describe('acting on one truck', () => {
  const truck = { params: { apparatus_id: 'e2' } };

  beforeEach(() => {
    for (const call of [mockGet, mockPost, mockPut, mockDelete]) {
      call.mockReset();
      call.mockResolvedValue({ data: {} });
    }
  });

  it('names the truck on every call', async () => {
    await equipmentCheckService.reportItemUsed('ti1', undefined, 1, 'e2');
    await equipmentCheckService.swapItemLot('ti1', 'lot-9', 1, undefined, 'e2');
    await equipmentCheckService.setItemQuantity('ti1', 3, 'e2');
    await equipmentCheckService.updateDeployedLot('ti1', 'dl1', { quantity: 0 }, 'e2');
    await equipmentCheckService.clearItemRestock('ti1', 'e2');
    await equipmentCheckService.getItemDeployedLots('ti1', 'e2');

    const item = '/equipment-checks/items/ti1';
    expect(mockPost).toHaveBeenCalledWith(`${item}/used`, { note: undefined, quantity_used: 1 }, truck);
    expect(mockPost).toHaveBeenCalledWith(`${item}/swap`, { inventory_lot_id: 'lot-9', quantity: 1 }, truck);
    expect(mockPut).toHaveBeenCalledWith(`${item}/quantity`, { quantity: 3 }, truck);
    expect(mockPut).toHaveBeenCalledWith(`${item}/deployed-lots/dl1`, { quantity: 0 }, truck);
    expect(mockDelete).toHaveBeenCalledWith(`${item}/used`, truck);
    expect(mockGet).toHaveBeenCalledWith(`${item}/deployed-lots`, truck);
  });

  it('asks for the checklist as that truck stands', async () => {
    mockGet.mockResolvedValue({ data: { compartments: [] } });
    await equipmentCheckService.getEquipmentCheckTemplate('tmpl-1', 'e2');
    expect(mockGet).toHaveBeenCalledWith('/equipment-checks/templates/tmpl-1', truck);
  });
});
