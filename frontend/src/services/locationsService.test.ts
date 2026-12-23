import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));
vi.mock('./apiClient', () => ({ default: { get: mockGet } }));

import { locationsService } from './facilitiesServices';

describe('locationsService.getLocations', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  // The endpoint answers with 100 rows unless asked for more, so every room
  // picker stopped at the first 100 locations by name.
  it('returns every location, reading on while a page comes back full', async () => {
    const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `loc-${from + i}` }));
    mockGet.mockResolvedValueOnce({ data: page(0, 1000) }).mockResolvedValueOnce({ data: page(1000, 5) });

    const all = await locationsService.getLocations({ is_active: true });

    expect(all).toHaveLength(1005);
    expect(mockGet.mock.calls.map((call) => call[1] as unknown)).toEqual([
      { params: { is_active: true, skip: 0, limit: 1000 } },
      { params: { is_active: true, skip: 1000, limit: 1000 } },
    ]);
  });

  it('asks once when everything fits', async () => {
    mockGet.mockResolvedValueOnce({ data: [{ id: 'loc-1' }] });

    await expect(locationsService.getLocations()).resolves.toEqual([{ id: 'loc-1' }]);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });
});
