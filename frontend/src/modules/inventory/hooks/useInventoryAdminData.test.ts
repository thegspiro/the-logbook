/**
 * The "Needs attention" queue's date wording.
 *
 * Two mistakes shared one helper. Every row's date went through a label that
 * read "Nd overdue", so a gear request, return or write-off filed three days
 * ago announced itself as three days overdue — a filing date is not a
 * deadline. And date-only deadlines (`expected_delivery_date`,
 * `next_inspection_due`) were compared as UTC midnight against the clock, so
 * a delivery due today was overdue from 7 pm the evening before in US
 * Eastern — or, as here, all evening on its own due date.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const mockGetEquipmentRequests = vi.fn();
const mockGetMaintenanceDueItems = vi.fn();
const mockGetOverdueCheckouts = vi.fn();
const mockGetReorderRequests = vi.fn();
const mockGetReturnRequests = vi.fn();
const mockGetWriteOffRequests = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getSummary: () => Promise.resolve({ total_items: 0 }),
    getLowStockItems: () => Promise.resolve([]),
    getReturnRequests: (...a: unknown[]) => mockGetReturnRequests(...a) as unknown,
    getEquipmentRequests: (...a: unknown[]) => mockGetEquipmentRequests(...a) as unknown,
    getSetupStatus: () => Promise.resolve({ is_complete: true }),
    getOverdueCheckouts: () => mockGetOverdueCheckouts() as unknown,
    getMaintenanceDueItems: (...a: unknown[]) => mockGetMaintenanceDueItems(...a) as unknown,
    getWriteOffRequests: (...a: unknown[]) => mockGetWriteOffRequests(...a) as unknown,
    getReorderRequests: (...a: unknown[]) => mockGetReorderRequests(...a) as unknown,
    getDepartureClearances: () => Promise.resolve({ clearances: [], total: 0 }),
  },
}));

vi.mock('../../../services/medicalSuppliesService', () => ({
  medicalSuppliesService: { getSummary: () => Promise.resolve({ expiring_soon: 0 }) },
}));

import { useInventoryAdminData } from './useInventoryAdminData';

const TZ = 'America/New_York';
// 9 pm on 10 December in New York, already 11 December in UTC.
const NOW = '2026-12-11T02:00:00Z';

const renderQueue = async () => {
  const { result } = renderHook(() =>
    useInventoryAdminData({ canManage: true, showsMedical: false, enabled: true, tz: TZ })
  );
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result.current.attentionRows;
};

describe('useInventoryAdminData — attention queue dates', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    for (const mock of [
      mockGetEquipmentRequests,
      mockGetMaintenanceDueItems,
      mockGetOverdueCheckouts,
      mockGetReorderRequests,
      mockGetReturnRequests,
      mockGetWriteOffRequests,
    ]) {
      mock.mockReset();
    }
    mockGetEquipmentRequests.mockResolvedValue({ requests: [], total: 0 });
    mockGetMaintenanceDueItems.mockResolvedValue([]);
    mockGetOverdueCheckouts.mockResolvedValue({ checkouts: [], total: 0 });
    mockGetReorderRequests.mockResolvedValue([]);
    mockGetReturnRequests.mockResolvedValue([]);
    mockGetWriteOffRequests.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says when a gear request, return or write-off was filed, never that it is overdue', async () => {
    const filed = '2026-12-08T01:00:00Z';
    mockGetEquipmentRequests.mockResolvedValue({
      requests: [{ id: 'r1', item_name: 'Radio', requester_name: 'Ann', created_at: filed }],
      total: 1,
    });
    mockGetReturnRequests.mockResolvedValue([
      { id: 'ret1', item_name: 'Coat', requester_name: 'Bo', created_at: filed },
    ]);
    mockGetWriteOffRequests.mockResolvedValue([
      { id: 'w1', item_name: 'Helmet', requester_name: 'Cy', created_at: filed },
    ]);

    const rows = await renderQueue();
    const whens = ['request-r1', 'return-ret1', 'writeoff-w1'].map((key) => rows.find((r) => r.key === key)?.when);
    for (const when of whens) {
      expect(when).toBe('Filed 3d ago · 12/7/2026');
    }
  });

  it('formats an overdue loan deadline in the department zone like Checkouts', async () => {
    mockGetOverdueCheckouts.mockResolvedValue({
      checkouts: [{ checkout_id: 'c1', item_name: 'Coat', expected_return_at: '2026-12-09T02:00:00Z' }],
      total: 1,
    });

    const rows = await renderQueue();
    expect(rows.find((r) => r.key === 'loan-c1')?.when).toBe('2d overdue · due Dec 8, 2026');
  });

  it('does not call a delivery due today overdue in the department’s evening', async () => {
    mockGetReorderRequests.mockResolvedValue([
      { id: 'due-today', item_name: 'Gloves', status: 'ordered', expected_delivery_date: '2026-12-10' },
      { id: 'due-yesterday', item_name: 'Boots', status: 'ordered', expected_delivery_date: '2026-12-09' },
    ]);

    const rows = await renderQueue();
    expect(rows.find((r) => r.key === 'delivery-due-today')).toBeUndefined();
    expect(rows.find((r) => r.key === 'delivery-due-yesterday')?.when).toBe('1d overdue · due Dec 9, 2026');
  });

  it('lists the rest of a partly delivered order as late, and no order that is not awaited', async () => {
    const late = { item_name: 'Boots', expected_delivery_date: '2026-12-09' };
    mockGetReorderRequests.mockResolvedValue(
      ['ordered', 'partially_received', 'received', 'approved', 'cancelled'].map((status) => ({
        ...late,
        id: status,
        status,
      }))
    );

    const rows = await renderQueue();
    expect(rows.filter((r) => r.key.startsWith('delivery-')).map((r) => r.key)).toEqual([
      'delivery-ordered',
      'delivery-partially_received',
    ]);
    // The filter runs here, so the request must not narrow to one status.
    expect(mockGetReorderRequests).toHaveBeenCalledWith();
  });

  it('grades an inspection due today as due, not overdue', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([
      { id: 'today', name: 'SCBA 1', next_inspection_due: '2026-12-10' },
      { id: 'late', name: 'SCBA 2', next_inspection_due: '2026-12-08' },
    ]);

    const rows = await renderQueue();
    const today = rows.find((r) => r.key === 'maintenance-today');
    expect(today?.when).toBe('Due Dec 10, 2026');
    expect(today?.severity).toBe('High');
    const late = rows.find((r) => r.key === 'maintenance-late');
    expect(late?.when).toBe('2d overdue · due Dec 8, 2026');
    expect(late?.severity).toBe('Critical');
  });
});
