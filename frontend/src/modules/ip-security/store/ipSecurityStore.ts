/**
 * IP Security Zustand Store
 */

import { create } from 'zustand';
import { registerSessionReset } from '../../../utils/sessionReset';
import { mapServerFieldErrors } from '../../../utils/serverFieldErrors';
import { createFetchAction, handleStoreError } from '../../../utils/storeHelpers';
import { ipSecurityService } from '../services/api';
import type {
  BlockedAccessAttempt,
  CountryBlockRule,
  CountryBlockRuleCreate,
  IPException,
  IPExceptionApprove,
  IPExceptionAuditLog,
  IPExceptionReject,
  IPExceptionRequestCreate,
  IPExceptionRevoke,
} from '../types';

interface IPSecurityData {
  // Data
  myExceptions: IPException[];
  pendingExceptions: IPException[];
  allExceptions: IPException[];
  allExceptionsTotal: number;
  blockedAttempts: BlockedAccessAttempt[];
  blockedAttemptsTotal: number;
  blockedCountries: CountryBlockRule[];
  // The server refuses changes to the list unless its operator allows them;
  // until it has said so, the page offers none.
  canManageCountries: boolean;
  auditLog: IPExceptionAuditLog[];

  // Loading states
  isLoading: boolean;
  isSaving: boolean;
  error: string | null;
  // The caller's own list's load failure, apart from `error`: a request
  // clears `error` on every attempt, and the list's failure must stay on
  // screen until a load succeeds.
  myExceptionsError: string | null;

  // Active tab tracking
  activeTab: 'pending' | 'all' | 'blocked-attempts' | 'blocked-countries' | 'my-requests';
}

interface IPSecurityState extends IPSecurityData {
  // Actions
  setActiveTab: (tab: IPSecurityState['activeTab']) => void;
  fetchMyExceptions: (includeExpired?: boolean) => Promise<void>;
  fetchPendingExceptions: () => Promise<void>;
  fetchAllExceptions: (status?: string, limit?: number, offset?: number) => Promise<void>;
  fetchBlockedAttempts: (limit?: number, offset?: number, countryCode?: string) => Promise<void>;
  fetchBlockedCountries: () => Promise<void>;
  fetchAuditLog: (exceptionId: string) => Promise<void>;
  requestException: (data: IPExceptionRequestCreate) => Promise<IPException>;
  approveException: (id: string, data: IPExceptionApprove) => Promise<void>;
  rejectException: (id: string, data: IPExceptionReject) => Promise<void>;
  revokeException: (id: string, data: IPExceptionRevoke) => Promise<void>;
  addBlockedCountry: (data: CountryBlockRuleCreate) => Promise<void>;
  removeBlockedCountry: (countryCode: string) => Promise<void>;
  clearError: () => void;
  /** Back to the initial state, for the account boundary (see authStore). */
  reset: () => void;
}

const initialState = (): IPSecurityData => ({
  myExceptions: [],
  pendingExceptions: [],
  allExceptions: [],
  allExceptionsTotal: 0,
  blockedAttempts: [],
  blockedAttemptsTotal: 0,
  blockedCountries: [],
  canManageCountries: false,
  auditLog: [],
  isLoading: false,
  isSaving: false,
  error: null,
  myExceptionsError: null,
  activeTab: 'pending',
});

// Numbers each load of the caller's own list, and only the latest may write:
// the Show expired toggle starts a second load while the first is in flight,
// and a slower first answer would otherwise replace the list the member asked
// for. `reset` advances it too, so a load that answers after sign-out cannot
// put the previous member's rows back.
let myExceptionsRequest = 0;

// The admin page's lists share one `isLoading` and one `error`, and a filter,
// a page or a tab change starts a load while the last is in flight. Each list
// keeps the number of its own latest load, so a slower earlier answer cannot
// replace a later one; the loading flag and the error belong to whichever load
// was started last, so a pending queue that fails after the admin moved to
// Blocked Countries does not put its failure over that tab. `reset` clears the
// per-list numbers and advances the shared one, discarding every load in flight.
type AdminList = 'pendingExceptions' | 'allExceptions' | 'blockedAttempts' | 'blockedCountries';
let adminListRequest = 0;
const latestAdminListRequest: Record<AdminList, number> = {
  pendingExceptions: 0,
  allExceptions: 0,
  blockedAttempts: 0,
  blockedCountries: 0,
};

/**
 * The Pending tab shows this many of the oldest waiting requests. The queue is
 * fetched one past it, because the endpoint returns no total and the page has
 * to say when more are waiting than it shows.
 */
export const PENDING_QUEUE_PAGE_SIZE = 50;

async function loadAdminList<R>(
  set: (partial: Partial<IPSecurityData>) => void,
  list: AdminList,
  fetch: () => Promise<R>,
  apply: (result: R) => Partial<IPSecurityData>,
  fallback: string
): Promise<void> {
  const request = ++adminListRequest;
  latestAdminListRequest[list] = request;
  set({ isLoading: true, error: null });
  try {
    const result = await fetch();
    if (latestAdminListRequest[list] === request) set(apply(result));
    if (request === adminListRequest) set({ isLoading: false });
  } catch (err: unknown) {
    if (request !== adminListRequest) return;
    set({ error: handleStoreError(err, fallback), isLoading: false });
  }
}

export const useIPSecurityStore = create<IPSecurityState>((set) => ({
  ...initialState(),

  setActiveTab: (tab) => set({ activeTab: tab }),

  fetchMyExceptions: async (includeExpired?: boolean) => {
    const request = ++myExceptionsRequest;
    // Cleared up front so nothing from an earlier load, or an earlier member,
    // stays on screen while this one is answered or after it fails.
    set({ myExceptions: [], isLoading: true, error: null, myExceptionsError: null });
    try {
      const rows = await ipSecurityService.getMyExceptions(includeExpired ?? false);
      if (request !== myExceptionsRequest) return;
      set({ myExceptions: rows, isLoading: false });
    } catch (err: unknown) {
      if (request !== myExceptionsRequest) return;
      const message = handleStoreError(err, 'Failed to load your IP exceptions');
      set({ error: message, myExceptionsError: message, isLoading: false });
    }
  },

  fetchPendingExceptions: () =>
    loadAdminList(
      set,
      'pendingExceptions',
      () => ipSecurityService.getPendingExceptions(PENDING_QUEUE_PAGE_SIZE + 1, 0),
      (rows) => ({ pendingExceptions: rows }),
      'Failed to load pending exceptions'
    ),

  fetchBlockedCountries: () =>
    loadAdminList(
      set,
      'blockedCountries',
      () => Promise.all([ipSecurityService.getBlockedCountries(), ipSecurityService.getCountryRuleManagement()]),
      ([rows, canManage]) => ({ blockedCountries: rows, canManageCountries: canManage }),
      'Failed to load blocked countries'
    ),

  fetchAuditLog: createFetchAction(
    set,
    (exceptionId: string) => ipSecurityService.getExceptionAuditLog(exceptionId),
    'auditLog',
    'Failed to load audit log'
  ),

  fetchAllExceptions: (status?: string, limit = 50, offset = 0) =>
    loadAdminList(
      set,
      'allExceptions',
      () => ipSecurityService.getAllExceptions(status, limit, offset),
      (res) => ({ allExceptions: res.items, allExceptionsTotal: res.total }),
      'Failed to load exceptions'
    ),

  fetchBlockedAttempts: (limit = 50, offset = 0, countryCode?: string) =>
    loadAdminList(
      set,
      'blockedAttempts',
      () => ipSecurityService.getBlockedAttempts(limit, offset, countryCode),
      (res) => ({ blockedAttempts: res.items, blockedAttemptsTotal: res.total }),
      'Failed to load blocked attempts'
    ),

  // Mutations — custom logic, keep inline
  requestException: async (data: IPExceptionRequestCreate) => {
    set({ isSaving: true, error: null });
    try {
      const exception = await ipSecurityService.requestException(data);
      set((state) => ({
        myExceptions: [exception, ...state.myExceptions],
        isSaving: false,
      }));
      return exception;
    } catch (err: unknown) {
      // A validation refusal is the request form's to show on the field it
      // names (forms review F-2); as `error` it would also be toasted, under
      // the API's field name.
      set(
        mapServerFieldErrors(err, {})
          ? { isSaving: false }
          : { error: handleStoreError(err, 'Failed to submit IP exception request'), isSaving: false }
      );
      throw err;
    }
  },

  approveException: async (id: string, data: IPExceptionApprove) => {
    set({ isSaving: true, error: null });
    try {
      const updated = await ipSecurityService.approveException(id, data);
      set((state) => ({
        pendingExceptions: state.pendingExceptions.filter((e) => e.id !== id),
        allExceptions: state.allExceptions.map((e) => (e.id === id ? updated : e)),
        isSaving: false,
      }));
    } catch (err: unknown) {
      set({ error: handleStoreError(err, 'Failed to approve exception'), isSaving: false });
      throw err;
    }
  },

  rejectException: async (id: string, data: IPExceptionReject) => {
    set({ isSaving: true, error: null });
    try {
      const updated = await ipSecurityService.rejectException(id, data);
      set((state) => ({
        pendingExceptions: state.pendingExceptions.filter((e) => e.id !== id),
        allExceptions: state.allExceptions.map((e) => (e.id === id ? updated : e)),
        isSaving: false,
      }));
    } catch (err: unknown) {
      set({ error: handleStoreError(err, 'Failed to reject exception'), isSaving: false });
      throw err;
    }
  },

  revokeException: async (id: string, data: IPExceptionRevoke) => {
    set({ isSaving: true, error: null });
    try {
      const updated = await ipSecurityService.revokeException(id, data);
      set((state) => ({
        allExceptions: state.allExceptions.map((e) => (e.id === id ? updated : e)),
        isSaving: false,
      }));
    } catch (err: unknown) {
      set({ error: handleStoreError(err, 'Failed to revoke exception'), isSaving: false });
      throw err;
    }
  },

  addBlockedCountry: async (data: CountryBlockRuleCreate) => {
    set({ isSaving: true, error: null });
    try {
      const rule = await ipSecurityService.addBlockedCountry(data);
      set((state) => ({
        // Blocking a listed country again updates its one rule.
        blockedCountries: [...state.blockedCountries.filter((c) => c.countryCode !== rule.countryCode), rule],
        isSaving: false,
      }));
    } catch (err: unknown) {
      set({ error: handleStoreError(err, 'Failed to add blocked country'), isSaving: false });
      throw err;
    }
  },

  removeBlockedCountry: async (countryCode: string) => {
    set({ isSaving: true, error: null });
    try {
      await ipSecurityService.removeBlockedCountry(countryCode);
      set((state) => ({
        blockedCountries: state.blockedCountries.filter((c) => c.countryCode !== countryCode.toUpperCase()),
        isSaving: false,
      }));
    } catch (err: unknown) {
      set({ error: handleStoreError(err, 'Failed to remove blocked country'), isSaving: false });
      throw err;
    }
  },

  clearError: () => set({ error: null }),

  reset: () => {
    myExceptionsRequest += 1;
    adminListRequest += 1;
    for (const list of Object.keys(latestAdminListRequest) as AdminList[]) latestAdminListRequest[list] = 0;
    set(initialState());
  },
}));

// SEC: this store holds the member's own IP exceptions (addresses and
// justifications) and, for an admin, the department's queue and blocked
// attempts. On a shared terminal the next member read the previous one's on
// My IP Exceptions, so it is emptied at sign-out and at every sign-in (one
// that replaces an expired session never runs logout). Registered from this
// side so the auth store, part of every first load, does not import this
// module.
registerSessionReset(() => useIPSecurityStore.getState().reset());
