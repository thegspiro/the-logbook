/**
 * App review B15 pass 8 — what the store records about a load, beyond the
 * data itself.
 *
 * - A failed load is recorded as failed, so a screen can say so instead of
 *   reading an empty list as "nothing pending" or "no hours this month".
 * - Only the latest entries request may write: Pending Review and All Entries
 *   share one list, and a slow answer for one tab landed under the other.
 * - Approve, reject, edit and bulk approve re-read the page the officer is on,
 *   not page 1 at the server's default size under a pager still on page 3.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const listMy = vi.fn();
const listAll = vi.fn();
const editEntry = vi.fn();
const review = vi.fn();
const bulkApprove = vi.fn();
const getSummary = vi.fn();
const getPendingCount = vi.fn();
const listActiveSessions = vi.fn();

vi.mock('../services/api', () => ({
  adminHoursCategoryService: { list: vi.fn() },
  adminHoursClockService: { getActiveSession: vi.fn() },
  adminHoursEntryService: {
    listMy: (...args: unknown[]) => listMy(...args) as unknown,
    listAll: (...args: unknown[]) => listAll(...args) as unknown,
    editEntry: (...args: unknown[]) => editEntry(...args) as unknown,
    review: (...args: unknown[]) => review(...args) as unknown,
    bulkApprove: (...args: unknown[]) => bulkApprove(...args) as unknown,
    getSummary: (...args: unknown[]) => getSummary(...args) as unknown,
    getPendingCount: (...args: unknown[]) => getPendingCount(...args) as unknown,
    listActiveSessions: (...args: unknown[]) => listActiveSessions(...args) as unknown,
  },
}));

import { useAdminHoursStore } from './adminHoursStore';

const state = () => useAdminHoursStore.getState();

const page = (ids: string[], total = ids.length) => ({
  entries: ids.map((id) => ({ id })),
  total,
  skip: 0,
  limit: 20,
});

const summary = (totalHours: number) => ({
  totalHours,
  totalEntries: 1,
  approvedHours: totalHours,
  approvedEntries: 1,
  pendingHours: 0,
  pendingEntries: 0,
  byCategory: [],
  periodStart: null,
  periodEnd: null,
});

/** A promise the test settles by hand, to order two responses. */
const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

beforeEach(() => {
  for (const fn of [listMy, listAll, editEntry, review, bulkApprove, getSummary, getPendingCount, listActiveSessions]) {
    fn.mockReset();
  }
  listMy.mockResolvedValue(page([]));
  listAll.mockResolvedValue(page([]));
  editEntry.mockResolvedValue({});
  review.mockResolvedValue({});
  bulkApprove.mockResolvedValue({ approvedCount: 1 });
  getSummary.mockResolvedValue(summary(1));
  getPendingCount.mockResolvedValue(0);
  listActiveSessions.mockResolvedValue([]);
  state().reset();
});

describe('a failed load is recorded as failed', () => {
  it("records the member's entry list failing, and clears it on the next good load", async () => {
    listMy.mockRejectedValueOnce(new Error('offline'));
    await state().fetchMyEntries();
    expect(state().myEntriesLoadFailed).toBe(true);

    await state().fetchMyEntries();
    expect(state().myEntriesLoadFailed).toBe(false);
  });

  it("records the officer's entry list failing", async () => {
    listAll.mockRejectedValueOnce(new Error('offline'));
    await state().fetchAllEntries({ status: 'pending' });
    expect(state().allEntriesLoadFailed).toBe(true);

    await state().fetchAllEntries({ status: 'pending' });
    expect(state().allEntriesLoadFailed).toBe(false);
  });

  it("records the member's own summary failing", async () => {
    getSummary.mockRejectedValueOnce(new Error('offline'));
    await state().fetchMySummary({ userId: 'u-1' });
    expect(state().mySummaryLoadFailed).toBe(true);

    await state().fetchMySummary({ userId: 'u-1' });
    expect(state().mySummaryLoadFailed).toBe(false);
  });

  it('records the department summary failing', async () => {
    getSummary.mockRejectedValueOnce(new Error('offline'));
    await state().fetchSummary();
    expect(state().summaryLoadFailed).toBe(true);

    await state().fetchSummary();
    expect(state().summaryLoadFailed).toBe(false);
  });

  it('records the active sessions failing', async () => {
    listActiveSessions.mockRejectedValueOnce(new Error('offline'));
    await state().fetchActiveSessions();
    expect(state().activeSessionsLoadFailed).toBe(true);

    await state().fetchActiveSessions();
    expect(state().activeSessionsLoadFailed).toBe(false);
  });
});

describe('only the latest entries request writes', () => {
  it('ignores an earlier officer list answering after a later one', async () => {
    const slow = deferred<ReturnType<typeof page>>();
    listAll.mockImplementationOnce(() => slow.promise).mockResolvedValueOnce(page(['pending-1']));

    const first = state().fetchAllEntries({ status: '' });
    await state().fetchAllEntries({ status: 'pending' });
    slow.resolve(page(['approved-1', 'approved-2']));
    await first;

    expect(state().allEntries.map((e) => e.id)).toEqual(['pending-1']);
    expect(state().entriesLoading).toBe(false);
  });

  it('ignores an earlier member list answering after a later one', async () => {
    const slow = deferred<ReturnType<typeof page>>();
    listMy.mockImplementationOnce(() => slow.promise).mockResolvedValueOnce(page(['rejected-1']));

    const first = state().fetchMyEntries({});
    await state().fetchMyEntries({ status: 'rejected' });
    slow.resolve(page(['any-1', 'any-2']));
    await first;

    expect(state().myEntries.map((e) => e.id)).toEqual(['rejected-1']);
  });

  it('drops an entries answer still in flight at sign-out', async () => {
    const slow = deferred<ReturnType<typeof page>>();
    listMy.mockImplementationOnce(() => slow.promise);

    const pending = state().fetchMyEntries();
    state().reset();
    slow.resolve(page(['previous-member-entry']));
    await pending;

    expect(state().myEntries).toEqual([]);
  });
});

describe('a review re-reads the page the officer is on', () => {
  const pageThree = { status: 'pending', skip: 40, limit: 20 };

  beforeEach(async () => {
    await state().fetchAllEntries(pageThree);
    listAll.mockClear();
  });

  it('after an approval', async () => {
    await state().reviewEntry('e-1', 'approve');
    expect(listAll).toHaveBeenCalledWith(pageThree);
  });

  it('after a rejection', async () => {
    await state().reviewEntry('e-1', 'reject', 'Not on the roster');
    expect(listAll).toHaveBeenCalledWith(pageThree);
  });

  it('after an edit', async () => {
    await state().editEntry('e-1', { description: 'Fixed' });
    expect(listAll).toHaveBeenCalledWith(pageThree);
  });

  it('after a bulk approval', async () => {
    await state().bulkApprove(['e-1', 'e-2']);
    expect(listAll).toHaveBeenCalledWith(pageThree);
  });
});
