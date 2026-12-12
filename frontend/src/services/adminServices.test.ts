/**
 * memberStatusService list methods read every page.
 *
 * The leave and training-waiver endpoints page with skip/limit and default to
 * 100 rows. The waiver screen matches each leave to the training waiver it
 * created, so a truncated list made linked waivers look standalone.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();

vi.mock('./apiClient', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    post: (...args: unknown[]) => mockPost(...args) as unknown,
  },
}));

import {
  AUDIT_EXPORT_PAGE_SIZE,
  LIST_ALL_PAGE_SIZE,
  auditLogService,
  dashboardService,
  integrationsService,
  memberQualificationService,
  memberStatusService,
  qualificationCatalogueService,
} from './adminServices';

const rows = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${i}` }));

describe.each([
  ['listLeavesOfAbsence', '/users/leaves-of-absence'],
  ['listTrainingWaivers', '/training/waivers'],
] as const)('memberStatusService.%s', (method, url) => {
  beforeEach(() => {
    mockGet.mockReset();
    mockGet.mockResolvedValue({ data: [] });
  });

  it('requests further pages until a short page, and concatenates them', async () => {
    mockGet
      .mockResolvedValueOnce({ data: rows('a', LIST_ALL_PAGE_SIZE) })
      .mockResolvedValueOnce({ data: rows('b', LIST_ALL_PAGE_SIZE) })
      .mockResolvedValueOnce({ data: rows('c', 3) });

    const result = await memberStatusService[method]({ active_only: false });

    expect(mockGet).toHaveBeenCalledTimes(3);
    expect(mockGet.mock.calls.map((c) => c[0] as string)).toEqual([url, url, url]);
    expect(mockGet.mock.calls.map((c) => (c[1] as { params: unknown }).params)).toEqual([
      { active_only: false, skip: 0, limit: LIST_ALL_PAGE_SIZE },
      { active_only: false, skip: LIST_ALL_PAGE_SIZE, limit: LIST_ALL_PAGE_SIZE },
      { active_only: false, skip: 2 * LIST_ALL_PAGE_SIZE, limit: LIST_ALL_PAGE_SIZE },
    ]);
    expect(result).toHaveLength(2 * LIST_ALL_PAGE_SIZE + 3);
    expect(result[0]).toEqual({ id: 'a-0' });
    expect(result[LIST_ALL_PAGE_SIZE]).toEqual({ id: 'b-0' });
    expect(result[result.length - 1]).toEqual({ id: 'c-2' });
  });

  it('stops after one request when the first page is short', async () => {
    mockGet.mockResolvedValueOnce({ data: rows('a', 2) });

    const result = await memberStatusService[method]({ user_id: 'u1' });

    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith(url, { params: { user_id: 'u1', skip: 0, limit: LIST_ALL_PAGE_SIZE } });
    expect(result).toHaveLength(2);
  });

  it('asks for the next page after an exactly full one, and stops on the empty page', async () => {
    mockGet.mockResolvedValueOnce({ data: rows('a', LIST_ALL_PAGE_SIZE) }).mockResolvedValueOnce({ data: [] });

    const result = await memberStatusService[method]();

    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(LIST_ALL_PAGE_SIZE);
  });

  it('treats a non-array body as an empty page rather than looping', async () => {
    mockGet.mockResolvedValueOnce({ data: '<html>captive portal</html>' });

    await expect(memberStatusService[method]()).resolves.toEqual([]);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });
});

describe('integrationsService.linkExistingGoogleMembers', () => {
  const url = '/integrations/google-workspace/link-existing';

  beforeEach(() => {
    mockPost.mockReset();
    mockPost.mockResolvedValue({ data: { applied: false, linked: 2 } });
  });

  it('previews when given no count', async () => {
    await integrationsService.linkExistingGoogleMembers();
    expect(mockPost).toHaveBeenCalledWith(url, null, { params: { apply: false } });
  });

  it('applies exactly the confirmed count, even when it is zero', async () => {
    await integrationsService.linkExistingGoogleMembers(0);
    expect(mockPost).toHaveBeenCalledWith(url, null, { params: { apply: true, expected: 0 } });
  });
});

describe('integrationsService.getGoogleWorkspaceAttention', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it('reads the list from the attention endpoint', async () => {
    mockGet.mockResolvedValue({ data: { items: [{ user_id: 'u1' }] } });
    const items = await integrationsService.getGoogleWorkspaceAttention();
    expect(mockGet).toHaveBeenCalledWith('/integrations/google-workspace/attention');
    expect(items).toEqual([{ user_id: 'u1' }]);
  });
});

// DASH-40: the Action Items screen reads the paged route; the bare-list
// /dashboard/action-items stays, capped, for existing API clients.
describe('dashboardService.getActionItems', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it('asks the paged route and returns its totals', async () => {
    mockGet.mockResolvedValue({
      data: { items: [{ id: 'a1' }], total: 40, open_total: 12, overdue_total: 3, limit: 25, offset: 25 },
    });

    const page = await dashboardService.getActionItems({ open_only: true, limit: 25, offset: 25 });

    expect(mockGet).toHaveBeenCalledWith('/dashboard/action-items/page', {
      params: { open_only: true, limit: 25, offset: 25 },
    });
    expect(page).toEqual({
      items: [{ id: 'a1' }],
      total: 40,
      open_total: 12,
      overdue_total: 3,
      limit: 25,
      offset: 25,
    });
  });

  it('reads an unexpected body as an empty page', async () => {
    mockGet.mockResolvedValue({ data: '<html>captive portal</html>' });

    const page = await dashboardService.getActionItems();

    expect(page.items).toEqual([]);
    expect(page.total).toBe(0);
  });
});

describe('qualificationCatalogueService.get', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it('returns both lists as the server sent them', async () => {
    const catalogue = {
      built_in: [{ code: 'emt', label: 'EMT', positions: ['ems'] }],
      department: [
        { id: 'd1', code: 'dept_swimmer', label: 'Swimmer', description: null, holders: 0, seats: [], courses: [] },
      ],
    };
    mockGet.mockResolvedValueOnce({ data: catalogue });

    expect(await qualificationCatalogueService.get()).toEqual(catalogue);
    expect(mockGet).toHaveBeenCalledWith('/qualifications', undefined);
  });

  it('reads past the cache when asked for a fresh copy', async () => {
    mockGet.mockResolvedValueOnce({ data: { built_in: [], department: [] } });

    await qualificationCatalogueService.get({ fresh: true });

    expect(mockGet).toHaveBeenCalledWith('/qualifications', { _skipCache: true });
  });

  it('gives an entry without its own lists empty ones, since the panel reads their lengths', async () => {
    mockGet.mockResolvedValueOnce({
      data: { built_in: [], department: [{ id: 'd1', code: 'dept_swimmer', label: 'Swimmer', holders: 0 }] },
    });

    const catalogue = await qualificationCatalogueService.get();

    expect(catalogue.department[0]).toMatchObject({ seats: [], courses: [] });
  });

  it.each([[{}], [null], ['<html>'], [{ built_in: 'no', department: null }]])(
    'reads a body without the lists (%j) as empty lists, so the screens that map over them do not throw',
    async (data) => {
      mockGet.mockResolvedValueOnce({ data });

      expect(await qualificationCatalogueService.get()).toEqual({ built_in: [], department: [] });
    }
  );
});

describe('memberQualificationService.list', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it('returns the list as the server sent it', async () => {
    const held = [{ qualification_code: 'emt', label: 'EMT' }];
    mockGet.mockResolvedValueOnce({ data: held });

    expect(await memberQualificationService.list('member-2')).toEqual(held);
    expect(mockGet).toHaveBeenCalledWith('/users/member-2/qualifications');
  });

  it.each([[{}], [null], ['<html>']])(
    'reads a body that is not a list (%j) as none on record, so the profile does not throw',
    async (data) => {
      mockGet.mockResolvedValueOnce({ data });

      expect(await memberQualificationService.list('member-2')).toEqual([]);
    }
  );
});

describe('auditLogService.exportAll', () => {
  const page = (ids: number[]) => ({
    data: {
      exported_at: '2026-12-12T13:00:00+00:00',
      exported_by: 'it.manager',
      total_entries: ids.length,
      entries: ids.map((id) => ({ id, event_type: 'login', current_hash: `h${id}` })),
    },
  });
  const ids = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

  beforeEach(() => {
    mockGet.mockReset();
    mockGet.mockResolvedValue(page([]));
  });

  it('walks forward by id until a short page, and keeps every entry', async () => {
    mockGet
      .mockResolvedValueOnce(page(ids(1, AUDIT_EXPORT_PAGE_SIZE)))
      .mockResolvedValueOnce(page(ids(AUDIT_EXPORT_PAGE_SIZE + 1, 2)));

    const result = await auditLogService.exportAll({ severity: 'warning', event_category: 'security' });

    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(mockGet).toHaveBeenNthCalledWith(1, '/security/audit-log/export', {
      params: { severity: 'warning', event_category: 'security', start_id: undefined, limit: AUDIT_EXPORT_PAGE_SIZE },
    });
    expect(mockGet).toHaveBeenNthCalledWith(2, '/security/audit-log/export', {
      params: {
        severity: 'warning',
        event_category: 'security',
        start_id: AUDIT_EXPORT_PAGE_SIZE + 1,
        limit: AUDIT_EXPORT_PAGE_SIZE,
      },
    });
    expect(result.total_entries).toBe(AUDIT_EXPORT_PAGE_SIZE + 2);
    expect(result.entries[result.entries.length - 1]).toEqual({
      id: AUDIT_EXPORT_PAGE_SIZE + 2,
      event_type: 'login',
      current_hash: `h${AUDIT_EXPORT_PAGE_SIZE + 2}`,
    });
    expect(result.filters).toEqual({ severity: 'warning', event_category: 'security' });
    expect(result.exported_by).toBe('it.manager');
  });

  it('makes one request when the first page is short', async () => {
    mockGet.mockResolvedValueOnce(page([4, 9]));
    const result = await auditLogService.exportAll();
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(result.entries.map((e) => e.id)).toEqual([4, 9]);
  });

  it('rejects a body that is not the export rather than saving an empty file', async () => {
    mockGet.mockResolvedValueOnce({ data: '<html>proxy error</html>' });
    await expect(auditLogService.exportAll()).rejects.toThrow('unexpected response');
  });
});
