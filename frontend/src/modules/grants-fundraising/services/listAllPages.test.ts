import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
vi.mock('../../../utils/createApiClient', () => ({
  createApiClient: () => ({ get: (...args: unknown[]) => mockGet(...args) as unknown }),
}));

import { fundraisingService, grantsService } from './api';

const rows = (count: number, from = 0) => Array.from({ length: count }, (_, i) => ({ id: `r${from + i}` }));

/**
 * These lists fill pickers and pages that search, total and count what they
 * loaded, so a list that stopped at the API's page ceiling was wrong without
 * saying so.
 */
describe('lists that load every record', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockGet.mockImplementation((_url: string, { params }: { params: { skip: number; limit: number } }) =>
      Promise.resolve({ data: rows(Math.max(0, Math.min(params.limit, 1200 - params.skip)), params.skip) })
    );
  });

  it.each([
    ['opportunities', () => grantsService.listOpportunities({ activeOnly: false })],
    ['campaigns', () => fundraisingService.listCampaigns({ status: 'active' })],
    ['donors', () => fundraisingService.listDonors({ search: 'lopez' })],
    ['donations', () => fundraisingService.listDonations()],
    ['pledges', () => fundraisingService.listPledges({ donorId: 'd1' })],
    ['fundraising events', () => fundraisingService.listFundraisingEvents()],
  ])('reads %s past the first page', async (_name, list) => {
    const loaded = await list();

    expect(new Set(loaded.map((row) => row.id)).size).toBe(1200);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('keeps the filter on every page', async () => {
    await fundraisingService.listPledges({ donorId: 'd1' });

    expect(mockGet).toHaveBeenNthCalledWith(2, '/grants/pledges', {
      params: { campaign_id: undefined, donor_id: 'd1', status: undefined, skip: 1000, limit: 1000 },
    });
  });
});
