/**
 * Finance Store
 *
 * Zustand store for managing finance module state.
 */

import { create } from 'zustand';
import {
  approvalChainService,
  approvalService,
  budgetCategoryService,
  budgetService,
  checkRequestService,
  duesService,
  expenseReportService,
  financeDashboardService,
  fiscalYearService,
  purchaseRequestService,
} from '../services/api';
import type {
  ApprovalChain,
  ApprovalChainCreatePayload,
  ApprovalChainStep,
  ApprovalChainStepCreatePayload,
  ApprovalChainStepUpdatePayload,
  ApprovalChainUpdatePayload,
  Budget,
  BudgetCategory,
  BudgetSummary,
  CheckRequest,
  DuesSchedule,
  DuesSummary,
  ExpenseReport,
  FinanceDashboard,
  FiscalYear,
  MemberDues,
  PendingApproval,
  PurchaseRequest,
} from '../types';
import { handleStoreError } from '../../../utils/storeHelpers';
import { useAuthStore } from '../../../stores/authStore';

/** A chain's steps in the order the backend walks them (see get_approval_records). */
function orderedSteps(chains: ApprovalChain[], chainId: string): ApprovalChainStep[] {
  const chain = chains.find((c) => c.id === chainId);
  return [...(chain?.steps ?? [])].sort(
    (a, b) => a.stepOrder - b.stepOrder || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  );
}

/**
 * Write step_order 1..n for `steps` as given, touching only the steps whose
 * order changes — a swap of neighbours in a contiguous chain is two PUTs.
 * Nothing constrains step_order to be unique, so the transient duplicate
 * between the two writes is harmless.
 */
async function renumberSteps(chainId: string, steps: ApprovalChainStep[]): Promise<void> {
  for (const [index, step] of steps.entries()) {
    if (step.stepOrder !== index + 1) {
      await approvalChainService.updateStep(chainId, step.id, { step_order: index + 1 });
    }
  }
}

/**
 * The step was deleted and only the renumbering after it failed, so the page
 * must not report the delete itself as failed. In a chain whose numbers were
 * distinct the failure leaves only a gap, which routing ignores (it reads the
 * order, not the numbers); in one where two steps already shared a number
 * (FIN2-34/36) a part-way renumbering can reorder them, so the page points
 * the officer at the order rather than vouching for it.
 */
export class StepRenumberError extends Error {
  constructor(cause: unknown) {
    super('The step was deleted, but the steps after it could not be renumbered.', { cause });
    this.name = 'StepRenumberError';
  }
}

interface FinanceState {
  // Data
  fiscalYears: FiscalYear[];
  budgetCategories: BudgetCategory[];
  budgets: Budget[];
  budgetSummary: BudgetSummary | null;
  approvalChains: ApprovalChain[];
  // The chains' own load, apart from the shared `isLoading`/`error`: the
  // settings page loads categories at the same time, and their answer used to
  // end the chains' loading state early, or put their error under the chains.
  approvalChainsLoad: 'idle' | 'loading' | 'loaded' | 'failed';
  pendingApprovals: PendingApproval[];
  purchaseRequests: PurchaseRequest[];
  selectedPurchaseRequest: PurchaseRequest | null;
  expenseReports: ExpenseReport[];
  selectedExpenseReport: ExpenseReport | null;
  checkRequests: CheckRequest[];
  selectedCheckRequest: CheckRequest | null;
  duesSchedules: DuesSchedule[];
  memberDues: MemberDues[];
  duesSummary: DuesSummary | null;
  dashboard: FinanceDashboard | null;

  // Loading states
  isLoading: boolean;
  error: string | null;

  // Fiscal Year Actions
  fetchFiscalYears: () => Promise<void>;
  createFiscalYear: (data: { name: string; startDate: string; endDate: string }) => Promise<FiscalYear>;
  activateFiscalYear: (id: string) => Promise<void>;

  // Budget Actions
  fetchBudgetCategories: () => Promise<void>;
  fetchBudgets: (params?: { fiscalYearId?: string; categoryId?: string }) => Promise<void>;
  fetchBudgetSummary: (fiscalYearId: string) => Promise<void>;
  createBudget: (data: {
    fiscalYearId: string;
    categoryId: string;
    amountBudgeted: number;
    notes?: string;
  }) => Promise<Budget>;

  // Approval Chain Actions
  fetchApprovalChains: () => Promise<void>;
  createApprovalChain: (data: ApprovalChainCreatePayload) => Promise<ApprovalChain>;
  deleteApprovalChain: (id: string) => Promise<void>;
  // Chain edits and every step mutation re-fetch the chain list afterwards,
  // success or failure, and rethrow so the caller can say what went wrong.
  updateApprovalChain: (id: string, data: ApprovalChainUpdatePayload) => Promise<void>;
  addChainStep: (chainId: string, data: ApprovalChainStepCreatePayload) => Promise<void>;
  updateChainStep: (chainId: string, stepId: string, data: ApprovalChainStepUpdatePayload) => Promise<void>;
  deleteChainStep: (chainId: string, stepId: string) => Promise<void>;
  moveChainStep: (chainId: string, stepId: string, direction: 'up' | 'down') => Promise<void>;

  // Approval Actions
  fetchPendingApprovals: () => Promise<void>;
  /** `overrideReason`: an approvals admin acting on a step they are not the named approver of. */
  approveStep: (
    stepRecordId: string,
    notes?: string,
    overrideReason?: string,
    acknowledgeLate?: boolean
  ) => Promise<void>;
  denyStep: (stepRecordId: string, notes?: string, overrideReason?: string) => Promise<void>;

  // Purchase Request Actions
  fetchPurchaseRequests: (params?: { status?: string; fiscalYearId?: string }) => Promise<void>;
  fetchPurchaseRequest: (id: string) => Promise<void>;
  createPurchaseRequest: (data: Partial<PurchaseRequest>) => Promise<PurchaseRequest>;
  submitPurchaseRequest: (id: string) => Promise<void>;

  // Expense Report Actions
  fetchExpenseReports: (params?: { status?: string }) => Promise<void>;
  fetchExpenseReport: (id: string) => Promise<void>;
  createExpenseReport: (data: Partial<ExpenseReport>) => Promise<ExpenseReport>;
  submitExpenseReport: (id: string) => Promise<void>;

  // Check Request Actions
  fetchCheckRequests: (params?: { status?: string }) => Promise<void>;
  fetchCheckRequest: (id: string) => Promise<void>;
  createCheckRequest: (data: Partial<CheckRequest>) => Promise<CheckRequest>;
  submitCheckRequest: (id: string) => Promise<void>;

  // Dues Actions
  fetchDuesSchedules: () => Promise<void>;
  fetchMemberDues: (params?: { scheduleId?: string; userId?: string; status?: string }) => Promise<void>;
  fetchDuesSummary: (scheduleId?: string) => Promise<void>;

  // Dashboard
  fetchDashboard: () => Promise<void>;
}

/**
 * The record each detail page asked for last, so an answer for one opened
 * before it cannot land over it.
 */
const latestDetailId = { purchase: '', expense: '', check: '' };

/**
 * One counter per list. Two quick taps on a status tab, dues schedule or
 * fiscal year otherwise left the tab naming one filter over the other's rows
 * or totals, whichever answer arrived last (app-review FIN6-F6).
 */
const listTickets: Record<string, number> = {};
const takeListTicket = (key: string): number => {
  listTickets[key] = (listTickets[key] ?? 0) + 1;
  return listTickets[key];
};
const isLatestList = (key: string, ticket: number): boolean => listTickets[key] === ticket;

const emptyFinanceState = () => ({
  fiscalYears: [],
  budgetCategories: [],
  budgets: [],
  budgetSummary: null,
  approvalChains: [],
  approvalChainsLoad: 'idle' as const,
  pendingApprovals: [],
  purchaseRequests: [],
  selectedPurchaseRequest: null,
  expenseReports: [],
  selectedExpenseReport: null,
  checkRequests: [],
  selectedCheckRequest: null,
  duesSchedules: [],
  memberDues: [],
  duesSummary: null,
  dashboard: null,
  isLoading: false,
  error: null,
});

export const useFinanceStore = create<FinanceState>((set, get) => ({
  ...emptyFinanceState(),

  // Fiscal Year Actions
  fetchFiscalYears: async () => {
    set({ isLoading: true, error: null });
    try {
      const fiscalYears = await fiscalYearService.list();
      set({ fiscalYears, isLoading: false });
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to load fiscal years'), isLoading: false });
    }
  },

  createFiscalYear: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const fy = await fiscalYearService.create(data);
      set((state) => ({
        fiscalYears: [fy, ...state.fiscalYears],
        isLoading: false,
      }));
      return fy;
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to create fiscal year'), isLoading: false });
      throw err;
    }
  },

  activateFiscalYear: async (id) => {
    set({ isLoading: true, error: null });
    try {
      await fiscalYearService.activate(id);
      const fiscalYears = await fiscalYearService.list();
      set({ fiscalYears, isLoading: false });
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to activate fiscal year'), isLoading: false });
    }
  },

  // Budget Actions
  fetchBudgetCategories: async () => {
    set({ isLoading: true, error: null });
    try {
      const budgetCategories = await budgetCategoryService.list();
      set({ budgetCategories, isLoading: false });
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to load budget categories'), isLoading: false });
    }
  },

  fetchBudgets: async (params) => {
    const ticket = takeListTicket('budgets');
    set({ isLoading: true, error: null });
    try {
      const budgets = await budgetService.list(params);
      if (!isLatestList('budgets', ticket)) return;
      set({ budgets, isLoading: false });
    } catch (err) {
      if (!isLatestList('budgets', ticket)) return;
      // Emptied, not kept: the rows on screen belonged to the previous filter.
      set({ budgets: [], error: handleStoreError(err, 'Failed to load budgets'), isLoading: false });
    }
  },

  fetchBudgetSummary: async (fiscalYearId) => {
    try {
      const budgetSummary = await budgetService.getSummary(fiscalYearId);
      set({ budgetSummary });
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to load budget summary'), isLoading: false });
    }
  },

  createBudget: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const budget = await budgetService.create({ ...data, amountBudgeted: data.amountBudgeted.toFixed(2) });
      set((state) => ({
        budgets: [...state.budgets, budget],
        isLoading: false,
      }));
      return budget;
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to create budget'), isLoading: false });
      throw err;
    }
  },

  // Approval Chain Actions
  fetchApprovalChains: async () => {
    set({ isLoading: true, error: null, approvalChainsLoad: 'loading' });
    try {
      const approvalChains = await approvalChainService.list();
      set({ approvalChains, isLoading: false, approvalChainsLoad: 'loaded' });
    } catch (err) {
      set({
        error: handleStoreError(err, 'Failed to load approval chains'),
        isLoading: false,
        approvalChainsLoad: 'failed',
      });
    }
  },

  createApprovalChain: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const chain = await approvalChainService.create(data);
      set((state) => ({
        approvalChains: [...state.approvalChains, chain],
        isLoading: false,
      }));
      return chain;
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to create approval chain'), isLoading: false });
      throw err;
    }
  },

  deleteApprovalChain: async (id) => {
    await approvalChainService.delete(id);
    set((state) => ({
      approvalChains: state.approvalChains.filter((c) => c.id !== id),
    }));
  },

  updateApprovalChain: async (id, data) => {
    try {
      await approvalChainService.update(id, data);
    } finally {
      await get().fetchApprovalChains();
    }
  },

  addChainStep: async (chainId, data) => {
    try {
      await approvalChainService.addStep(chainId, data);
    } finally {
      await get().fetchApprovalChains();
    }
  },

  updateChainStep: async (chainId, stepId, data) => {
    try {
      await approvalChainService.updateStep(chainId, stepId, data);
    } finally {
      await get().fetchApprovalChains();
    }
  },

  deleteChainStep: async (chainId, stepId) => {
    try {
      await approvalChainService.deleteStep(chainId, stepId);
      const remaining = orderedSteps(get().approvalChains, chainId).filter((s) => s.id !== stepId);
      try {
        await renumberSteps(chainId, remaining);
      } catch (err: unknown) {
        throw new StepRenumberError(err);
      }
    } finally {
      await get().fetchApprovalChains();
    }
  },

  moveChainStep: async (chainId, stepId, direction) => {
    try {
      const steps = orderedSteps(get().approvalChains, chainId);
      const from = steps.findIndex((s) => s.id === stepId);
      const to = direction === 'up' ? from - 1 : from + 1;
      const moving = steps[from];
      const other = steps[to];
      if (from < 0 || !moving || !other) return;
      steps[from] = other;
      steps[to] = moving;
      await renumberSteps(chainId, steps);
    } finally {
      await get().fetchApprovalChains();
    }
  },

  // Approval Actions
  fetchPendingApprovals: async () => {
    try {
      const pendingApprovals = await approvalService.getPending();
      set({ pendingApprovals, error: null });
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to load pending approvals'), isLoading: false });
    }
  },

  // A decision rejects to its caller instead of landing in `error`: the dialog
  // that made it has to stay open and name the API's reason (a self-approval
  // refusal, a step that moved on), and the page-level banner `error` feeds is
  // shared with whatever that page loaded. Refreshing the list afterwards is
  // best-effort — the decision itself has already been recorded.
  approveStep: async (stepRecordId, notes, overrideReason, acknowledgeLate) => {
    if (acknowledgeLate) {
      await approvalService.approve(stepRecordId, notes, overrideReason, true);
    } else {
      await approvalService.approve(stepRecordId, notes, overrideReason);
    }
    try {
      const pendingApprovals = await approvalService.getPending();
      set({ pendingApprovals });
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to refresh pending approvals') });
    }
  },

  denyStep: async (stepRecordId, notes, overrideReason) => {
    await approvalService.deny(stepRecordId, notes, overrideReason);
    try {
      const pendingApprovals = await approvalService.getPending();
      set({ pendingApprovals });
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to refresh pending approvals') });
    }
  },

  // Purchase Request Actions
  fetchPurchaseRequests: async (params) => {
    const ticket = takeListTicket('purchaseRequests');
    set({ isLoading: true, error: null });
    try {
      const purchaseRequests = await purchaseRequestService.list(params);
      if (!isLatestList('purchaseRequests', ticket)) return;
      set({ purchaseRequests, isLoading: false });
    } catch (err) {
      if (!isLatestList('purchaseRequests', ticket)) return;
      // Emptied, not kept: the rows on screen belonged to the previous filter.
      set({ purchaseRequests: [], error: handleStoreError(err, 'Failed to load purchase requests'), isLoading: false });
    }
  },

  fetchPurchaseRequest: async (id) => {
    // Another record's copy is dropped at once: its buttons acted on this
    // id while showing that one's number and amount (app-review FIN6-F2).
    latestDetailId.purchase = id;
    set((state) => ({
      isLoading: true,
      error: null,
      selectedPurchaseRequest: state.selectedPurchaseRequest?.id === id ? state.selectedPurchaseRequest : null,
    }));
    try {
      const selectedPurchaseRequest = await purchaseRequestService.get(id);
      if (latestDetailId.purchase !== id) return;
      set({ selectedPurchaseRequest, isLoading: false });
    } catch (err) {
      if (latestDetailId.purchase !== id) return;
      set({ error: handleStoreError(err, 'Failed to load purchase request'), isLoading: false });
    }
  },

  createPurchaseRequest: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const pr = await purchaseRequestService.create(data);
      set((state) => ({
        purchaseRequests: [pr, ...state.purchaseRequests],
        isLoading: false,
      }));
      return pr;
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to create purchase request'), isLoading: false });
      throw err;
    }
  },

  submitPurchaseRequest: async (id) => {
    set({ isLoading: true, error: null });
    try {
      const pr = await purchaseRequestService.submit(id);
      set((state) => ({
        purchaseRequests: state.purchaseRequests.map((p) => (p.id === id ? pr : p)),
        selectedPurchaseRequest: state.selectedPurchaseRequest?.id === id ? pr : state.selectedPurchaseRequest,
        isLoading: false,
      }));
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to submit purchase request'), isLoading: false });
      throw err;
    }
  },

  // Expense Report Actions
  fetchExpenseReports: async (params) => {
    const ticket = takeListTicket('expenseReports');
    set({ isLoading: true, error: null });
    try {
      const expenseReports = await expenseReportService.list(params);
      if (!isLatestList('expenseReports', ticket)) return;
      set({ expenseReports, isLoading: false });
    } catch (err) {
      if (!isLatestList('expenseReports', ticket)) return;
      // Emptied, not kept: the rows on screen belonged to the previous filter.
      set({ expenseReports: [], error: handleStoreError(err, 'Failed to load expense reports'), isLoading: false });
    }
  },

  fetchExpenseReport: async (id) => {
    // Another record's copy is dropped at once: its buttons acted on this
    // id while showing that one's number and amount (app-review FIN6-F2).
    latestDetailId.expense = id;
    set((state) => ({
      isLoading: true,
      error: null,
      selectedExpenseReport: state.selectedExpenseReport?.id === id ? state.selectedExpenseReport : null,
    }));
    try {
      const selectedExpenseReport = await expenseReportService.get(id);
      if (latestDetailId.expense !== id) return;
      set({ selectedExpenseReport, isLoading: false });
    } catch (err) {
      if (latestDetailId.expense !== id) return;
      set({ error: handleStoreError(err, 'Failed to load expense report'), isLoading: false });
    }
  },

  createExpenseReport: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const er = await expenseReportService.create(data);
      set((state) => ({
        expenseReports: [er, ...state.expenseReports],
        isLoading: false,
      }));
      return er;
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to create expense report'), isLoading: false });
      throw err;
    }
  },

  submitExpenseReport: async (id) => {
    set({ isLoading: true, error: null });
    try {
      const er = await expenseReportService.submit(id);
      set((state) => ({
        expenseReports: state.expenseReports.map((e) => (e.id === id ? er : e)),
        selectedExpenseReport: state.selectedExpenseReport?.id === id ? er : state.selectedExpenseReport,
        isLoading: false,
      }));
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to submit expense report'), isLoading: false });
      throw err;
    }
  },

  // Check Request Actions
  fetchCheckRequests: async (params) => {
    const ticket = takeListTicket('checkRequests');
    set({ isLoading: true, error: null });
    try {
      const checkRequests = await checkRequestService.list(params);
      if (!isLatestList('checkRequests', ticket)) return;
      set({ checkRequests, isLoading: false });
    } catch (err) {
      if (!isLatestList('checkRequests', ticket)) return;
      // Emptied, not kept: the rows on screen belonged to the previous filter.
      set({ checkRequests: [], error: handleStoreError(err, 'Failed to load check requests'), isLoading: false });
    }
  },

  fetchCheckRequest: async (id) => {
    // Another record's copy is dropped at once: its buttons acted on this
    // id while showing that one's number and amount (app-review FIN6-F2).
    latestDetailId.check = id;
    set((state) => ({
      isLoading: true,
      error: null,
      selectedCheckRequest: state.selectedCheckRequest?.id === id ? state.selectedCheckRequest : null,
    }));
    try {
      const selectedCheckRequest = await checkRequestService.get(id);
      if (latestDetailId.check !== id) return;
      set({ selectedCheckRequest, isLoading: false });
    } catch (err) {
      if (latestDetailId.check !== id) return;
      set({ error: handleStoreError(err, 'Failed to load check request'), isLoading: false });
    }
  },

  createCheckRequest: async (data) => {
    set({ isLoading: true, error: null });
    try {
      const cr = await checkRequestService.create(data);
      set((state) => ({
        checkRequests: [cr, ...state.checkRequests],
        isLoading: false,
      }));
      return cr;
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to create check request'), isLoading: false });
      throw err;
    }
  },

  submitCheckRequest: async (id) => {
    set({ isLoading: true, error: null });
    try {
      const cr = await checkRequestService.submit(id);
      set((state) => ({
        checkRequests: state.checkRequests.map((c) => (c.id === id ? cr : c)),
        selectedCheckRequest: state.selectedCheckRequest?.id === id ? cr : state.selectedCheckRequest,
        isLoading: false,
      }));
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to submit check request'), isLoading: false });
      throw err;
    }
  },

  // Dues Actions
  fetchDuesSchedules: async () => {
    set({ isLoading: true, error: null });
    try {
      const duesSchedules = await duesService.listSchedules();
      set({ duesSchedules, isLoading: false });
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to load dues schedules'), isLoading: false });
    }
  },

  fetchMemberDues: async (params) => {
    const ticket = takeListTicket('memberDues');
    set({ isLoading: true, error: null });
    try {
      const memberDues = await duesService.listMemberDues(params);
      if (!isLatestList('memberDues', ticket)) return;
      set({ memberDues, isLoading: false });
    } catch (err) {
      if (!isLatestList('memberDues', ticket)) return;
      // Emptied, not kept: the rows on screen belonged to the previous filter.
      set({ memberDues: [], error: handleStoreError(err, 'Failed to load member dues'), isLoading: false });
    }
  },

  fetchDuesSummary: async (scheduleId) => {
    const ticket = takeListTicket('duesSummary');
    try {
      const duesSummary = await duesService.getSummary(scheduleId);
      if (!isLatestList('duesSummary', ticket)) return;
      set({ duesSummary });
    } catch (err) {
      if (!isLatestList('duesSummary', ticket)) return;
      set({ duesSummary: null, error: handleStoreError(err, 'Failed to load dues summary'), isLoading: false });
    }
  },

  // Dashboard
  fetchDashboard: async () => {
    set({ isLoading: true, error: null });
    try {
      const dashboard = await financeDashboardService.getDashboard();
      set({ dashboard, isLoading: false });
    } catch (err) {
      set({ error: handleStoreError(err, 'Failed to load finance dashboard'), isLoading: false });
    }
  },
}));

// The store is memory-only and outlives a sign-out. On a shared station the
// next member saw the treasurer's every-member dues list (and dashboard, and
// cached requests) until their own narrower fetch landed, or for good if it
// failed (app-review FIN6-F3). Subscribed here rather than reset from the
// auth store, which is in the first load: importing this module there would
// pull the finance services into every page's initial download.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id === previous.user?.id) return;
  latestDetailId.purchase = '';
  latestDetailId.expense = '';
  latestDetailId.check = '';
  for (const key of Object.keys(listTickets)) takeListTicket(key);
  useFinanceStore.setState(emptyFinanceState());
});
