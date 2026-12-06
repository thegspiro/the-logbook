import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
vi.mock('./apiClient', () => ({
  default: { get: (...args: unknown[]) => mockGet(...args) as unknown },
}));

import { getSeriesEligibility } from './attendanceWaiverSeriesService';

describe('getSeriesEligibility', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it("asks the meeting workflow's route, with each occurrence read as a single answer", async () => {
    mockGet.mockResolvedValue({
      data: { occurrences: [{ event_id: 'evt-1', allowed: true, beyond_cap: true }, { event_id: 'evt-2' }] },
    });

    const answer = await getSeriesEligibility('business_meeting', 'evt-1');

    expect(mockGet).toHaveBeenCalledWith('/meetings/waiver-requests/series-eligibility', {
      params: { event_id: 'evt-1' },
    });
    expect(answer.map((o) => [o.event_id, o.allowed, o.beyond_cap])).toEqual([
      ['evt-1', true, true],
      ['evt-2', false, false],
    ]);
  });

  it("asks the training workflow's route, and reads an answer with no list as no occurrences", async () => {
    mockGet.mockResolvedValue({ data: {} });

    await expect(getSeriesEligibility('training_session', 'evt-1')).resolves.toEqual([]);
    expect(mockGet).toHaveBeenCalledWith('/training/waivers/requests/series-eligibility', {
      params: { event_id: 'evt-1' },
    });
  });
});
