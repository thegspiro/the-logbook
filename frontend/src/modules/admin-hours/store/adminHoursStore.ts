/**
 * Admin Hours Zustand Store
 */

import { create } from 'zustand';
import { handleStoreError } from '../../../utils/storeHelpers';
import { adminHoursCategoryService, adminHoursClockService, adminHoursEntryService } from '../services/api';
import type {
  AdminHoursCategory,
  AdminHoursCategoryCreate,
  AdminHoursCategoryUpdate,
  AdminHoursEntry,
  AdminHoursEntryEdit,
  AdminHoursActiveSession,
  AdminHoursActiveSessionAdmin,
  AdminHoursSummary,
} from '../types';
import { asArray } from '../../../utils/asArray';
import { registerSessionReset } from '../../../utils/sessionReset';

interface AllEntriesQuery {
  status?: string | undefined;
  categoryId?: string | undefined;
  userId?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
  skip?: number | undefined;
  limit?: number | undefined;
}

interface AdminHoursState {
  // Categories
  categories: AdminHoursCategory[];
  categoriesLoading: boolean;
  /** The last category load failed: an empty list is then not "no categories". */
  categoriesLoadFailed: boolean;

  // Entries
  myEntries: AdminHoursEntry[];
  myEntriesTotal: number;
  allEntries: AdminHoursEntry[];
  allEntriesTotal: number;
  entriesLoading: boolean;
  /** The last load of each list failed: an empty list is then not "nothing to show". */
  myEntriesLoadFailed: boolean;
  allEntriesLoadFailed: boolean;

  // Active session (personal)
  activeSession: AdminHoursActiveSession | null;
  activeSessionLoading: boolean;

  // Active sessions (admin view - all org)
  activeSessions: AdminHoursActiveSessionAdmin[];
  activeSessionsLoading: boolean;
  activeSessionsLoadFailed: boolean;

  // Summary (organization-wide reporting view)
  summary: AdminHoursSummary | null;
  summaryLoadFailed: boolean;

  // Summary scoped to the signed-in member. Kept separate from `summary`
  // because the org view and the personal view are live at different routes
  // over the same store: sharing one slice let the last org-wide fetch linger
  // under the "My Admin Hours" headings until the personal fetch resolved.
  mySummary: AdminHoursSummary | null;
  mySummaryLoading: boolean;
  mySummaryLoadFailed: boolean;

  // Pending count (for badge)
  pendingCount: number;

  // General
  error: string | null;

  // Category actions
  fetchCategories: (includeInactive?: boolean) => Promise<void>;
  createCategory: (data: AdminHoursCategoryCreate) => Promise<AdminHoursCategory>;
  updateCategory: (id: string, data: AdminHoursCategoryUpdate) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;

  // Clock actions
  clockIn: (categoryId: string) => Promise<void>;
  clockOut: (entryId: string) => Promise<void>;
  clockOutByCategory: (categoryId: string) => Promise<void>;
  fetchActiveSession: () => Promise<void>;

  // Entry actions
  fetchMyEntries: (params?: {
    status?: string | undefined;
    categoryId?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
    skip?: number | undefined;
    limit?: number | undefined;
  }) => Promise<void>;
  fetchAllEntries: (params?: AllEntriesQuery) => Promise<void>;
  editEntry: (entryId: string, data: AdminHoursEntryEdit) => Promise<void>;
  reviewEntry: (entryId: string, action: 'approve' | 'reject', reason?: string) => Promise<void>;
  bulkApprove: (entryIds: string[]) => Promise<{ approvedCount: number; skippedSelf: number }>;
  fetchSummary: (params?: {
    userId?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
  }) => Promise<void>;
  fetchMySummary: (params: {
    userId: string;
    startDate?: string | undefined;
    endDate?: string | undefined;
  }) => Promise<void>;
  fetchPendingCount: () => Promise<void>;

  // Active sessions (admin)
  fetchActiveSessions: () => Promise<void>;
  forceClockOut: (entryId: string) => Promise<void>;

  clearError: () => void;
  /** Back to the signed-out state; called at the account boundary. */
  reset: () => void;
}

// Monotonically increasing token for summary requests. The Summary tab fires
// a new fetch on every preset change; without this, a slow earlier response
// arriving after a fast later one would overwrite the selected range's data.
let summaryRequestToken = 0;
let mySummaryRequestToken = 0;
// The same for the entry lists. Pending Review and All Entries share
// `allEntries`, so a slow answer for the tab just left landed under the other.
let myEntriesRequestToken = 0;
let allEntriesRequestToken = 0;
// The officer list's current query. A review re-reads it, so the officer stays
// on the page and filter they are looking at rather than being shown page 1 at
// the server's default size under a pager that still reads page 3.
let lastAllEntriesQuery: AllEntriesQuery = { status: 'pending' };

/** The store's data, without its actions: everything `reset()` must restore. */
type AdminHoursData = {
  [
    K in keyof AdminHoursState as AdminHoursState[K] extends (...args: never[]) => unknown ? never : K
  ]: AdminHoursState[K];
};

// A factory, and typed as the whole data slice, so a field added to the state
// later cannot be left out of `reset()` and survive into the next account.
const makeInitialState = (): AdminHoursData => ({
  categories: [],
  categoriesLoading: false,
  categoriesLoadFailed: false,
  myEntries: [],
  myEntriesTotal: 0,
  allEntries: [],
  allEntriesTotal: 0,
  entriesLoading: false,
  myEntriesLoadFailed: false,
  allEntriesLoadFailed: false,
  activeSession: null,
  activeSessionLoading: false,
  activeSessions: [],
  activeSessionsLoading: false,
  activeSessionsLoadFailed: false,
  summary: null,
  summaryLoadFailed: false,
  mySummary: null,
  mySummaryLoading: false,
  mySummaryLoadFailed: false,
  pendingCount: 0,
  error: null,
});

export const useAdminHoursStore = create<AdminHoursState>((set, get) => ({
  ...makeInitialState(),

  // =========================================================================
  // Categories
  // =========================================================================

  fetchCategories: async (includeInactive = false) => {
    set({ categoriesLoading: true, error: null });
    try {
      const categories = await adminHoursCategoryService.list({ includeInactive });
      set({ categories, categoriesLoading: false, categoriesLoadFailed: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to load categories'),
        categoriesLoading: false,
        categoriesLoadFailed: true,
      });
    }
  },

  createCategory: async (data) => {
    set({ error: null });
    try {
      const category = await adminHoursCategoryService.create(data);
      await get().fetchCategories(true);
      return category;
    } catch (error) {
      const msg = handleStoreError(error, 'Failed to create category');
      set({ error: msg });
      throw error;
    }
  },

  updateCategory: async (id, data) => {
    set({ error: null });
    try {
      await adminHoursCategoryService.update(id, data);
      await get().fetchCategories(true);
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to update category') });
      throw error;
    }
  },

  deleteCategory: async (id) => {
    set({ error: null });
    try {
      await adminHoursCategoryService.delete(id);
      await get().fetchCategories(true);
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to delete category') });
      throw error;
    }
  },

  // =========================================================================
  // Clock In / Clock Out
  // =========================================================================

  clockIn: async (categoryId) => {
    set({ error: null });
    try {
      await adminHoursClockService.clockIn(categoryId);
      await get().fetchActiveSession();
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to clock in') });
      throw error;
    }
  },

  clockOut: async (entryId) => {
    set({ error: null });
    try {
      await adminHoursClockService.clockOut(entryId);
      set({ activeSession: null });
      await get().fetchMyEntries();
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to clock out') });
      // The session may already be over: an officer's force clock-out, the
      // stale-session sweep or another device. Re-read it, or the card stays
      // up and every tap fails the same way until the page is reloaded.
      void get().fetchActiveSession();
      throw error;
    }
  },

  clockOutByCategory: async (categoryId) => {
    set({ error: null });
    try {
      await adminHoursClockService.clockOutByCategory(categoryId);
      set({ activeSession: null });
      await get().fetchMyEntries();
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to clock out') });
      throw error;
    }
  },

  fetchActiveSession: async () => {
    set({ activeSessionLoading: true });
    try {
      const session = await adminHoursClockService.getActiveSession();
      set({ activeSession: session, activeSessionLoading: false });
    } catch {
      set({ activeSession: null, activeSessionLoading: false });
    }
  },

  // =========================================================================
  // Entries
  // =========================================================================

  fetchMyEntries: async (params) => {
    const requestToken = ++myEntriesRequestToken;
    set({ entriesLoading: true, error: null });
    try {
      const result = await adminHoursEntryService.listMy(params);
      if (requestToken !== myEntriesRequestToken) return;
      // Envelope response: the array sits below the top level, out of reach
      // of the service-boundary asArray guard, and the page reads .length
      // off it unchecked.
      set({
        myEntries: asArray(result.entries),
        myEntriesTotal: result.total ?? 0,
        entriesLoading: false,
        myEntriesLoadFailed: false,
      });
    } catch (error) {
      if (requestToken !== myEntriesRequestToken) return;
      set({
        error: handleStoreError(error, 'Failed to load entries'),
        entriesLoading: false,
        myEntriesLoadFailed: true,
      });
    }
  },

  fetchAllEntries: async (params) => {
    const requestToken = ++allEntriesRequestToken;
    lastAllEntriesQuery = params ?? {};
    set({ entriesLoading: true, error: null });
    try {
      const result = await adminHoursEntryService.listAll(params);
      if (requestToken !== allEntriesRequestToken) return;
      set({
        allEntries: asArray(result.entries),
        allEntriesTotal: result.total ?? 0,
        entriesLoading: false,
        allEntriesLoadFailed: false,
      });
    } catch (error) {
      if (requestToken !== allEntriesRequestToken) return;
      set({
        error: handleStoreError(error, 'Failed to load entries'),
        entriesLoading: false,
        allEntriesLoadFailed: true,
      });
    }
  },

  editEntry: async (entryId, data) => {
    set({ error: null });
    try {
      await adminHoursEntryService.editEntry(entryId, data);
      await get().fetchAllEntries(lastAllEntriesQuery);
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to update entry') });
      throw error;
    }
  },

  reviewEntry: async (entryId, action, reason) => {
    set({ error: null });
    try {
      await adminHoursEntryService.review(entryId, action, reason);
      await get().fetchAllEntries(lastAllEntriesQuery);
      await get().fetchPendingCount();
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to review entry') });
      throw error;
    }
  },

  bulkApprove: async (entryIds) => {
    set({ error: null });
    try {
      const result = await adminHoursEntryService.bulkApprove(entryIds);
      await get().fetchAllEntries(lastAllEntriesQuery);
      await get().fetchPendingCount();
      return result;
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to bulk approve') });
      throw error;
    }
  },

  fetchSummary: async (params) => {
    const requestToken = ++summaryRequestToken;
    set({ error: null });
    try {
      const summary = await adminHoursEntryService.getSummary(params);
      // Only the latest request may write; a stale response would replace the
      // summary for the range the user has since selected.
      if (requestToken !== summaryRequestToken) return;
      set({ summary, summaryLoadFailed: false });
    } catch (error) {
      if (requestToken !== summaryRequestToken) return;
      set({ error: handleStoreError(error, 'Failed to load summary'), summaryLoadFailed: true });
    }
  },

  fetchMySummary: async (params) => {
    const requestToken = ++mySummaryRequestToken;
    set({ error: null, mySummaryLoading: true });
    try {
      const mySummary = await adminHoursEntryService.getSummary(params);
      if (requestToken !== mySummaryRequestToken) return;
      set({ mySummary, mySummaryLoading: false, mySummaryLoadFailed: false });
    } catch (error) {
      if (requestToken !== mySummaryRequestToken) return;
      set({
        error: handleStoreError(error, 'Failed to load summary'),
        mySummaryLoading: false,
        mySummaryLoadFailed: true,
      });
    }
  },

  fetchPendingCount: async () => {
    try {
      const count = await adminHoursEntryService.getPendingCount();
      set({ pendingCount: count });
    } catch {
      // silently fail - badge count is non-critical
    }
  },

  // =========================================================================
  // Active Sessions (Admin)
  // =========================================================================

  fetchActiveSessions: async () => {
    set({ activeSessionsLoading: true });
    try {
      const sessions = await adminHoursEntryService.listActiveSessions();
      set({ activeSessions: sessions, activeSessionsLoading: false, activeSessionsLoadFailed: false });
    } catch (error) {
      set({
        error: handleStoreError(error, 'Failed to load active sessions'),
        activeSessionsLoading: false,
        activeSessionsLoadFailed: true,
      });
    }
  },

  forceClockOut: async (entryId) => {
    set({ error: null });
    try {
      await adminHoursEntryService.forceClockOut(entryId);
      await get().fetchActiveSessions();
      await get().fetchPendingCount();
    } catch (error) {
      set({ error: handleStoreError(error, 'Failed to end session') });
      throw error;
    }
  },

  clearError: () => set({ error: null }),

  reset: () => {
    // A request still in flight belongs to the previous member.
    summaryRequestToken += 1;
    mySummaryRequestToken += 1;
    myEntriesRequestToken += 1;
    allEntriesRequestToken += 1;
    lastAllEntriesQuery = { status: 'pending' };
    set(makeInitialState());
  },
}));

// Cleared by the auth store at sign-in and sign-out (see utils/sessionReset).
registerSessionReset(() => useAdminHoursStore.getState().reset());
