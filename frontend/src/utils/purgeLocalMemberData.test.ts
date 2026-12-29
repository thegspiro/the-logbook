import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockClearAllDrafts = vi.fn();
const mockClearAllQueuedChecks = vi.fn();
const mockClearAllQueuedReports = vi.fn();
const mockClearAllGenericQueued = vi.fn();
const mockClearAllEquipmentCheckDrafts = vi.fn();
const mockPurgeSkillsStores = vi.fn();

vi.mock('./shiftReportDrafts', () => ({
  clearAllDrafts: () => mockClearAllDrafts() as number,
  blockDraftSaves: () => undefined,
}));
vi.mock('./offlineQueue', () => ({
  clearAllQueuedChecks: () => mockClearAllQueuedChecks() as Promise<number>,
}));
vi.mock('./shiftReportOfflineQueue', () => ({
  clearAllQueuedReports: () => mockClearAllQueuedReports() as Promise<number>,
}));
vi.mock('./genericOfflineQueue', () => ({
  clearAllGenericQueued: () => mockClearAllGenericQueued() as Promise<number>,
}));
vi.mock('./equipmentCheckDrafts', () => ({
  clearAllEquipmentCheckDrafts: () => mockClearAllEquipmentCheckDrafts() as Promise<number>,
}));
// The skills stores are purged by the store's own purge, which keeps each
// examiner's unsent evaluations (skillsHeldForExaminer.test.ts runs it for real).
vi.mock('./skillsTestOfflineStore', () => ({
  purgeSkillsStores: (discardFor: string | null) =>
    mockPurgeSkillsStores(discardFor) as Promise<{ discarded: number; held: number }>,
  releaseHeldSkillsEntries: () => Promise.resolve(),
}));

import { purgeLocalMemberData } from './purgeLocalMemberData';

describe('purgeLocalMemberData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockClearAllDrafts.mockReturnValue(0);
    mockClearAllQueuedChecks.mockResolvedValue(0);
    mockClearAllQueuedReports.mockResolvedValue(0);
    mockClearAllGenericQueued.mockResolvedValue(0);
    mockClearAllEquipmentCheckDrafts.mockResolvedValue(0);
    mockPurgeSkillsStores.mockResolvedValue({ discarded: 0, held: 0 });
  });

  it('clears offline skills testing and counts its unsent scorecards as lost', async () => {
    mockPurgeSkillsStores.mockResolvedValue({ discarded: 2, held: 1 });
    mockClearAllGenericQueued.mockResolvedValue(1);

    const result = await purgeLocalMemberData({ discardSkillsFor: 'examiner-1' });

    expect(mockPurgeSkillsStores).toHaveBeenCalledWith('examiner-1');
    expect(result.queuedSkillsTests).toBe(2);
    // Held for their examiner, so not lost.
    expect(result.heldSkillsTests).toBe(1);
    expect(result.unsyncedDiscarded).toBe(3);
  });

  it('names no examiner on an automatic purge, so every examiner’s are kept', async () => {
    await purgeLocalMemberData();

    expect(mockPurgeSkillsStores).toHaveBeenCalledWith(null);
  });

  it('clears every device-local store that can hold member PII', async () => {
    await purgeLocalMemberData();

    // These clear functions genuinely take no arguments, so the zero-arg
    // form of toHaveBeenCalledWith is the accurate assertion here (see the
    // Pitfall #13 note in CLAUDE.md — this is the narrow case it allows).
    expect(mockClearAllDrafts).toHaveBeenCalledWith();
    expect(mockClearAllDrafts).toHaveBeenCalledTimes(2);
    expect(mockClearAllQueuedChecks).toHaveBeenCalledWith();
    expect(mockClearAllQueuedReports).toHaveBeenCalledWith();
    expect(mockClearAllGenericQueued).toHaveBeenCalledWith();
    expect(mockClearAllEquipmentCheckDrafts).toHaveBeenCalledWith();
  });

  it('reports how much unsent work was discarded', async () => {
    mockClearAllDrafts.mockReturnValueOnce(3).mockReturnValueOnce(0);
    mockClearAllQueuedChecks.mockResolvedValue(2);
    mockClearAllQueuedReports.mockResolvedValue(5);
    mockClearAllGenericQueued.mockResolvedValue(1);
    mockClearAllEquipmentCheckDrafts.mockResolvedValue(4);

    const result = await purgeLocalMemberData();

    expect(result.drafts).toBe(7);
    expect(result.queuedChecks).toBe(2);
    expect(result.queuedReports).toBe(5);
    expect(result.queuedGeneric).toBe(1);
    // Drafts are local-only work-in-progress; only the queues held items
    // that were meant to reach the server.
    expect(result.unsyncedDiscarded).toBe(8);
  });

  it('sweeps drafts again after asynchronous queue cleanup', async () => {
    mockClearAllDrafts.mockReturnValueOnce(1).mockReturnValueOnce(2);
    let finishQueue!: (count: number) => void;
    mockClearAllQueuedChecks.mockReturnValue(
      new Promise<number>((resolve) => {
        finishQueue = resolve;
      })
    );

    const pending = purgeLocalMemberData();
    expect(mockClearAllDrafts).toHaveBeenCalledTimes(1);
    finishQueue(0);
    const result = await pending;

    expect(mockClearAllDrafts).toHaveBeenCalledTimes(2);
    // Both sweeps count towards the reported total.
    expect(result.drafts).toBe(3);
  });

  it('removes every form draft held in this tab, and counts it', async () => {
    sessionStorage.setItem('logbook:draft:u1:training-submission', JSON.stringify({ savedAt: 1, value: {} }));
    sessionStorage.setItem('logbook:draft:u2:add-member', JSON.stringify({ savedAt: 1, value: {} }));

    const result = await purgeLocalMemberData();

    expect(sessionStorage.getItem('logbook:draft:u1:training-submission')).toBeNull();
    expect(sessionStorage.getItem('logbook:draft:u2:add-member')).toBeNull();
    expect(result.drafts).toBe(2);
  });

  it('removes a form draft written while the asynchronous cleanup was running', async () => {
    let finishQueue!: (count: number) => void;
    mockClearAllQueuedChecks.mockReturnValue(
      new Promise<number>((resolve) => {
        finishQueue = resolve;
      })
    );

    const pending = purgeLocalMemberData();
    // The member is still signed in until the purge settles, so a keystroke
    // in this window writes a fresh draft.
    sessionStorage.setItem('logbook:draft:u1:add-member', JSON.stringify({ savedAt: 2, value: {} }));
    finishQueue(0);
    await pending;

    expect(sessionStorage.getItem('logbook:draft:u1:add-member')).toBeNull();
  });

  it('removes every saved department-store cart', async () => {
    localStorage.setItem('store-cart-m1-w1', JSON.stringify({ lines: [{ productId: 'p1', quantity: 1 }] }));
    localStorage.setItem('store-cart-m2-w1', JSON.stringify({ lines: [{ productId: 'p1', quantity: 1 }] }));

    await purgeLocalMemberData();

    expect(localStorage.getItem('store-cart-m1-w1')).toBeNull();
    expect(localStorage.getItem('store-cart-m2-w1')).toBeNull();
  });

  it('removes every unfinished training-program wizard draft', async () => {
    localStorage.setItem('program-wizard-draft-m1', JSON.stringify({ version: 1, savedAt: 1, data: {} }));
    localStorage.setItem('program-wizard-draft-m2', JSON.stringify({ version: 1, savedAt: 1, data: {} }));

    await purgeLocalMemberData();

    expect(localStorage.getItem('program-wizard-draft-m1')).toBeNull();
    expect(localStorage.getItem('program-wizard-draft-m2')).toBeNull();
  });

  it('still clears the other stores when one throws', async () => {
    mockClearAllDrafts.mockImplementation(() => {
      throw new Error('localStorage unavailable (private browsing)');
    });
    mockClearAllQueuedChecks.mockResolvedValue(4);

    const result = await purgeLocalMemberData();

    expect(mockClearAllQueuedChecks).toHaveBeenCalledWith();
    expect(mockClearAllQueuedReports).toHaveBeenCalledWith();
    expect(mockClearAllGenericQueued).toHaveBeenCalledWith();
    expect(result.drafts).toBe(0);
    expect(result.queuedChecks).toBe(4);
  });

  it('never rejects — a purge failure must not be able to block logout', async () => {
    mockClearAllDrafts.mockImplementation(() => {
      throw new Error('boom');
    });
    mockClearAllQueuedChecks.mockRejectedValue(new Error('idb gone'));
    mockClearAllQueuedReports.mockRejectedValue(new Error('idb gone'));
    mockClearAllGenericQueued.mockRejectedValue(new Error('idb gone'));
    mockPurgeSkillsStores.mockRejectedValue(new Error('idb gone'));

    await expect(purgeLocalMemberData()).resolves.toEqual({
      drafts: 0,
      queuedChecks: 0,
      queuedReports: 0,
      queuedGeneric: 0,
      queuedSkillsTests: 0,
      heldSkillsTests: 0,
      unsyncedDiscarded: 0,
    });
  });

  it('still settles when a store never resolves, and clears the rest', async () => {
    // A blocked IndexedDB upgrade leaves its promise pending forever. Logout
    // awaits this purge, so an unbounded wait would strand a member signed in
    // on a shared terminal — the exact risk the purge exists to remove.
    vi.useFakeTimers();
    try {
      mockClearAllQueuedChecks.mockReturnValue(new Promise(() => {}));
      mockClearAllGenericQueued.mockResolvedValue(2);

      const pending = purgeLocalMemberData();
      await vi.advanceTimersByTimeAsync(10_000);
      const result = await pending;

      expect(result.queuedChecks).toBe(0);
      // The stuck store must not prevent the others from being cleared.
      expect(mockClearAllGenericQueued).toHaveBeenCalledWith();
      expect(result.queuedGeneric).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('clearAllDrafts', () => {
  const REAL_KEY_PREFIX = 'shift-report-draft-';
  const EQUIPMENT_KEY_PREFIX = 'equipment-check-draft-';
  const INDEX_KEY = 'shift-report-draft-index';

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });
  afterEach(() => localStorage.clear());

  it('removes indexed drafts and any orphaned draft keys', async () => {
    vi.doUnmock('./shiftReportDrafts');
    const { clearAllDrafts } = await vi.importActual<typeof import('./shiftReportDrafts')>('./shiftReportDrafts');

    localStorage.setItem(`${REAL_KEY_PREFIX}shift-1`, JSON.stringify({ a: 1 }));
    localStorage.setItem(`${REAL_KEY_PREFIX}shift-2`, JSON.stringify({ a: 2 }));
    localStorage.setItem(`${EQUIPMENT_KEY_PREFIX}shift-1-template-1`, JSON.stringify({ notes: 'sensitive' }));
    localStorage.setItem(INDEX_KEY, JSON.stringify(['shift-1']));
    // A draft the index lost track of must still be purged — it holds the
    // same PII either way.
    localStorage.setItem('unrelated-key', 'keep me');

    const removed = clearAllDrafts();

    expect(localStorage.getItem(`${REAL_KEY_PREFIX}shift-1`)).toBeNull();
    expect(localStorage.getItem(`${REAL_KEY_PREFIX}shift-2`)).toBeNull();
    expect(localStorage.getItem(`${EQUIPMENT_KEY_PREFIX}shift-1-template-1`)).toBeNull();
    expect(localStorage.getItem(INDEX_KEY)).toBeNull();
    expect(localStorage.getItem('unrelated-key')).toBe('keep me');
    expect(removed).toBeGreaterThan(0);
  });

  it('still sweeps every draft namespace when the shift index is malformed', async () => {
    vi.doUnmock('./shiftReportDrafts');
    const { clearAllDrafts } = await vi.importActual<typeof import('./shiftReportDrafts')>('./shiftReportDrafts');

    localStorage.setItem(INDEX_KEY, '{not-json');
    localStorage.setItem(`${REAL_KEY_PREFIX}orphan`, JSON.stringify({ notes: 'private' }));
    localStorage.setItem(`${EQUIPMENT_KEY_PREFIX}standalone-template-1`, JSON.stringify({ notes: 'sensitive' }));

    expect(clearAllDrafts()).toBe(2);
    expect(localStorage.getItem(INDEX_KEY)).toBeNull();
    expect(localStorage.getItem(`${REAL_KEY_PREFIX}orphan`)).toBeNull();
    expect(localStorage.getItem(`${EQUIPMENT_KEY_PREFIX}standalone-template-1`)).toBeNull();
  });
});
