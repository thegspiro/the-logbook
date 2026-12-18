import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('./apiClient', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    post: (...args: unknown[]) => mockPost(...args) as unknown,
  },
}));

import { attendanceWaiverService, meetingWaiverService } from './attendanceWaiverService';

// A body that is not the declared shape (the e2e catch-all `{}`, a captive
// portal's HTML) must reach a screen as empty lists, not as a crash on .map.
describe('attendanceWaiverService response shapes', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it('turns a non-array /mine body into an empty list', async () => {
    mockGet.mockResolvedValue({ data: {} });
    await expect(attendanceWaiverService.listMine()).resolves.toEqual([]);
    expect(mockGet).toHaveBeenCalledWith('/training/waivers/requests/mine');
  });

  it('gives a malformed page empty items and a zero total', async () => {
    mockGet.mockResolvedValue({ data: {} });
    await expect(attendanceWaiverService.list({ status: 'pending', limit: 1 })).resolves.toMatchObject({
      items: [],
      total: 0,
    });
  });

  it('gives a request with no decision log an empty one', async () => {
    mockGet.mockResolvedValue({ data: { id: 'req-1' } });
    await expect(attendanceWaiverService.get('req-1')).resolves.toEqual({
      id: 'req-1',
      actions: [],
      attachments: [],
      can_attach: false,
      can_remove_attachment: false,
    });
  });

  it('gives a policy and an eligibility answer with no lists empty ones', async () => {
    mockGet.mockResolvedValue({ data: {} });
    await expect(attendanceWaiverService.getPolicy()).resolves.toEqual({
      categories: [],
      approver_position_ids: [],
      cc_position_ids: [],
      chief_alternate_user_id: null,
      attachment: 'off',
      attachment_retention_days: 365,
    });
    await expect(attendanceWaiverService.getEligibility('evt-1')).resolves.toEqual({
      categories: [],
      attachment: 'off',
    });
    expect(mockGet).toHaveBeenLastCalledWith('/training/waivers/requests/eligibility', {
      params: { event_id: 'evt-1' },
    });
  });

  it('keeps every request path under the uncacheable /training/waivers prefix', async () => {
    mockGet.mockResolvedValue({ data: [] });
    await attendanceWaiverService.listMine();
    expect(String(mockGet.mock.calls[0]?.[0])).toMatch(/^\/training\/waivers\//);
  });
});

describe('attendanceWaiverService series submission', () => {
  beforeEach(() => {
    mockPost.mockReset();
  });

  it('posts the whole series once and normalizes each request it returns', async () => {
    mockPost.mockResolvedValue({ data: [{ id: 'r1' }, { id: 'r2' }] });
    const body = { event_ids: ['e1', 'e2'], reason: 'Night shift' };
    const made = await attendanceWaiverService.submitSeries(body);
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenCalledWith('/training/waivers/requests/series', body);
    expect(made.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(made[0]?.actions).toEqual([]);
  });

  it('turns a non-array series body into an empty list', async () => {
    mockPost.mockResolvedValue({ data: {} });
    await expect(attendanceWaiverService.submitSeries({ event_ids: ['e1'] })).resolves.toEqual([]);
  });

  it('refuses documents where the workflow takes none', async () => {
    await expect(
      meetingWaiverService.submitSeriesWithAttachments({ event_ids: ['e1'] }, [new File(['x'], 'a.pdf')])
    ).rejects.toThrow('Documents cannot be filed with this request.');
    expect(mockPost).not.toHaveBeenCalled();
  });
});

describe('approveSeries', () => {
  beforeEach(() => {
    mockPost.mockReset();
  });

  it("posts to the workflow's series route and reads what was approved and left", async () => {
    mockPost.mockResolvedValue({
      data: {
        approved: [{ id: 'req-1' }],
        left_pending: [{ request: { id: 'req-2' }, reason: "Approving this would exceed the department's cap" }],
      },
    });

    const result = await meetingWaiverService.approveSeries('batch-1', ['req-1', 'req-2'], 'For the rotation');

    expect(mockPost).toHaveBeenCalledWith('/meetings/waiver-requests/series/batch-1/approve', {
      request_ids: ['req-1', 'req-2'],
      note: 'For the rotation',
    });
    expect(result.approved.map((r) => [r.id, r.actions])).toEqual([['req-1', []]]);
    expect(result.left_pending.map((l) => [l.request.id, l.reason])).toEqual([
      ['req-2', "Approving this would exceed the department's cap"],
    ]);
  });

  it('reads a body with no lists as nothing approved and nothing left', async () => {
    mockPost.mockResolvedValue({ data: {} });

    await expect(attendanceWaiverService.approveSeries('batch-1', ['req-1'])).resolves.toEqual({
      approved: [],
      left_pending: [],
    });
    expect(mockPost).toHaveBeenCalledWith('/training/waivers/requests/series/batch-1/approve', {
      request_ids: ['req-1'],
      note: undefined,
    });
  });
});

describe('withdrawSeries', () => {
  beforeEach(() => {
    mockPost.mockReset();
  });

  it("posts the shown requests to the workflow's series route and reads them back", async () => {
    mockPost.mockResolvedValue({ data: [{ id: 'req-1' }, { id: 'req-2' }] });

    const result = await meetingWaiverService.withdrawSeries('batch-1', ['req-1', 'req-2']);

    expect(mockPost).toHaveBeenCalledWith('/meetings/waiver-requests/series/batch-1/withdraw', {
      request_ids: ['req-1', 'req-2'],
    });
    expect(result.map((r) => [r.id, r.actions])).toEqual([
      ['req-1', []],
      ['req-2', []],
    ]);
  });
});
