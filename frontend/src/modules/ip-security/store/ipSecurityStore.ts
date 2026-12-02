/**
 * IP Security Zustand Store
 */

import { create } from 'zustand';
import { useAuthStore } from '../../../stores/authStore';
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

  // Simple fetches — use createFetchAction

  fetchPendingExceptions: createFetchAction(
    set,
    () => ipSecurityService.getPendingExceptions(),
    'pendingExceptions',
    'Failed to load pending exceptions'
  ),

  fetchBlockedCountries: createFetchAction(
    set,
    () => ipSecurityService.getBlockedCountries(),
    'blockedCountries',
    'Failed to load blocked countries'
  ),

  fetchAuditLog: createFetchAction(
    set,
    (exceptionId: string) => ipSecurityService.getExceptionAuditLog(exceptionId),
    'auditLog',
    'Failed to load audit log'
  ),

  // Multi-key fetches — keep inline (set multiple state keys from one response)
  fetchAllExceptions: async (status?: string, limit = 50, offset = 0) => {
    set({ isLoading: true, error: null });
    try {
      const res = await ipSecurityService.getAllExceptions(status, limit, offset);
      set({ allExceptions: res.items, allExceptionsTotal: res.total, isLoading: false });
    } catch (err: unknown) {
      set({ error: handleStoreError(err, 'Failed to load exceptions'), isLoading: false });
    }
  },

  fetchBlockedAttempts: async (limit = 50, offset = 0, countryCode?: string) => {
    set({ isLoading: true, error: null });
    try {
      const res = await ipSecurityService.getBlockedAttempts(limit, offset, countryCode);
      set({ blockedAttempts: res.items, blockedAttemptsTotal: res.total, isLoading: false });
    } catch (err: unknown) {
      set({ error: handleStoreError(err, 'Failed to load blocked attempts'), isLoading: false });
    }
  },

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
        blockedCountries: [...state.blockedCountries, rule],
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
    set(initialState());
  },
}));

// SEC: this store holds the member's own IP exceptions (addresses and
// justifications) and, for an admin, the department's queue and blocked
// attempts. On a shared terminal the next member read the previous one's on
// My IP Exceptions, so it is emptied whenever the signed-in member changes:
// at sign-out, and at a sign-in that replaces an expired session, which never
// runs logout. Subscribed from this side rather than called from the auth
// store, which is part of every first load and would otherwise pull this
// module into it; a module never loaded holds nothing to clear.
useAuthStore.subscribe((state, previous) => {
  if ((state.user?.id ?? null) !== (previous.user?.id ?? null)) {
    useIPSecurityStore.getState().reset();
  }
});
