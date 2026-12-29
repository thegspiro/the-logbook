/**
 * Grant overspend warnings where the treasurer pays: before the payment, in
 * the dialog that makes it, and after it, from the payment's own response.
 * Advice only: nothing here stops the payment (GF-7).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import type { PurchaseRequest } from '../types';

interface StoreHolder {
  current: Record<string, unknown>;
}

const { storeState, issue, markPrPaid, markErPaid, toastPlain, toastSuccess, toastError } = vi.hoisted(() => {
  const holder: StoreHolder = { current: {} };
  return {
    storeState: holder,
    issue: vi.fn(),
    markPrPaid: vi.fn(),
    markErPaid: vi.fn(),
    toastPlain: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
  };
});

vi.mock('../store/financeStore', () => ({
  useFinanceStore: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(storeState.current) : storeState.current,
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign((...args: unknown[]) => toastPlain(...args) as unknown, {
    success: (...args: unknown[]) => toastSuccess(...args) as unknown,
    error: (...args: unknown[]) => toastError(...args) as unknown,
  }),
}));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: { id: string } }) => unknown) =>
    selector({
      checkPermission: (p) => ['finance.view', 'finance.manage'].includes(p),
      user: { id: 'u-treasurer' },
    }),
}));
vi.mock('../services/api', () => ({
  quickBooksOnlineService: { postings: () => Promise.resolve([]) },
  checkRequestService: { issue: (...args: unknown[]) => issue(...args) as unknown },
  purchaseRequestService: { markPaid: (...args: unknown[]) => markPrPaid(...args) as unknown },
  expenseReportService: { markPaid: (...args: unknown[]) => markErPaid(...args) as unknown },
  functionalClassService: { setCheckRequest: vi.fn(), setExpenseLine: vi.fn(), setPurchaseRequest: vi.fn() },
  advanceService: { get: vi.fn(), deleteReturn: vi.fn() },
  approvalService: { manualApprove: vi.fn(), manualDeny: vi.fn() },
}));

import CheckRequestDetailPage from './CheckRequestDetailPage';
import ExpenseReportDetailPage from './ExpenseReportDetailPage';
import { MarkPaidDialog } from '../components/MarkPaidDialog';

const LINE_OVER = 'Budget line “SCBA packs” would be $20.00 over its $400.00 budget.';
const GRANT_OVER = 'Spending and reservations on this grant would be $20.00 over the $1,000.00 awarded.';

const renderAt = (path: string, pattern: string, element: React.ReactElement) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmProvider>
        <Routes>
          <Route path={pattern} element={element} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );

beforeEach(() => {
  for (const mock of [issue, markPrPaid, markErPaid, toastPlain, toastSuccess, toastError]) mock.mockReset();
});

describe('issuing a check charged to a grant', () => {
  beforeEach(() => {
    issue.mockResolvedValue({ id: 'cr-1', grantWarnings: [GRANT_OVER] });
    storeState.current = {
      selectedCheckRequest: {
        id: 'cr-1',
        organizationId: 'org-1',
        fiscalYearId: 'fy-1',
        requestNumber: 'CK-2026-0001',
        payeeName: 'Valley Fuel',
        amount: '420.00',
        status: 'approved',
        requestedBy: 'u-member',
        // The backend's answer for a treasurer who neither requested nor raised it.
        canIssue: true,
        receiptDocumentId: 'doc-1',
        receiptRequired: true,
        grantBudgetItemId: 'l-scba',
        grantTitle: 'AFG 2026',
        grantLineName: 'SCBA packs',
        grantWarnings: [LINE_OVER],
        approvalSteps: [],
        createdAt: '2026-12-10T16:00:00Z',
        updatedAt: '2026-12-10T16:00:00Z',
      },
      isLoading: false,
      error: null,
      fetchCheckRequest: vi.fn(),
      submitCheckRequest: vi.fn(),
    };
  });

  it('names the grant line the check is paid from', () => {
    renderAt('/finance/check-requests/cr-1', '/finance/check-requests/:id', <CheckRequestDetailPage />);

    expect(screen.getByText('AFG 2026 — SCBA packs')).toBeInTheDocument();
  });

  it('warns inside the issue dialog before the check is issued', async () => {
    const user = userEvent.setup();
    renderAt('/finance/check-requests/cr-1', '/finance/check-requests/:id', <CheckRequestDetailPage />);

    await user.click(screen.getByRole('button', { name: 'Issue Check' }));

    expect(within(screen.getByRole('dialog')).getByText(LINE_OVER)).toBeInTheDocument();
    expect(issue).not.toHaveBeenCalled();
  });

  it("shows the issued check's own warnings once it is issued", async () => {
    const user = userEvent.setup();
    renderAt('/finance/check-requests/cr-1', '/finance/check-requests/:id', <CheckRequestDetailPage />);

    await user.click(screen.getByRole('button', { name: 'Issue Check' }));
    await user.type(within(screen.getByRole('dialog')).getByLabelText(/Check number/), '10428');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Issue check' }));

    await waitFor(() => expect(issue).toHaveBeenCalledWith('cr-1', '10428'));
    expect(toastPlain).toHaveBeenCalledWith(GRANT_OVER, expect.objectContaining({ icon: '⚠️' }));
  });
});

describe('marking a grant-charged purchase request paid', () => {
  const purchase = {
    id: 'pr-1',
    requestNumber: 'PR-2026-0001',
    estimatedAmount: '420.00',
    grantBudgetItemId: 'l-scba',
    grantWarnings: [LINE_OVER],
  } as PurchaseRequest;

  it('warns in the dialog before payment, and toasts the payment’s warnings after', async () => {
    markPrPaid.mockResolvedValue({ ...purchase, status: 'paid', grantWarnings: [GRANT_OVER] });
    const onPaid = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <MarkPaidDialog purchase={purchase} onClose={vi.fn()} onPaid={onPaid} />
      </ConfirmProvider>
    );

    expect(within(screen.getByRole('dialog')).getByText(LINE_OVER)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark paid' }));

    await waitFor(() => expect(onPaid).toHaveBeenCalled());
    expect(toastPlain).toHaveBeenCalledWith(GRANT_OVER, expect.objectContaining({ icon: '⚠️' }));
  });

  it('shows nothing about grants for a payment that fits', async () => {
    markPrPaid.mockResolvedValue({ ...purchase, grantWarnings: [] });
    const onPaid = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <MarkPaidDialog purchase={{ ...purchase, grantWarnings: [] }} onClose={vi.fn()} onPaid={onPaid} />
      </ConfirmProvider>
    );

    expect(screen.queryByText(/can still be approved and paid/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark paid' }));

    await waitFor(() => expect(onPaid).toHaveBeenCalled());
    expect(toastPlain).not.toHaveBeenCalled();
  });
});

describe('marking a grant-charged expense report paid', () => {
  beforeEach(() => {
    markErPaid.mockResolvedValue({ id: 'er-1', grantWarnings: [GRANT_OVER] });
    storeState.current = {
      selectedExpenseReport: {
        id: 'er-1',
        organizationId: 'org-1',
        fiscalYearId: 'fy-1',
        reportNumber: 'ER-2026-0001',
        title: 'SCBA masks',
        submittedBy: 'u-member',
        totalAmount: '420.00',
        status: 'approved',
        grantWarnings: [LINE_OVER],
        lineItems: [
          {
            id: 'li-1',
            expenseReportId: 'er-1',
            description: 'SCBA mask',
            amount: '420.00',
            dateIncurred: '2026-12-01T12:00:00Z',
            expenseType: 'general',
            grantBudgetItemId: 'l-scba',
            grantTitle: 'AFG 2026',
            grantLineName: 'SCBA packs',
            createdAt: '2026-12-01T12:00:00Z',
          },
        ],
        approvalSteps: [],
        createdAt: '2026-12-10T16:00:00Z',
        updatedAt: '2026-12-10T16:00:00Z',
      },
      isLoading: false,
      error: null,
      fetchExpenseReport: vi.fn(),
      submitExpenseReport: vi.fn(),
    };
  });

  it('names the grant line each line is paid from', () => {
    renderAt('/finance/expenses/er-1', '/finance/expenses/:id', <ExpenseReportDetailPage />);

    expect(screen.getByText('Paid from grant: AFG 2026 — SCBA packs')).toBeInTheDocument();
  });

  it('warns in the confirmation before payment, and toasts the payment’s warnings after', async () => {
    const user = userEvent.setup();
    renderAt('/finance/expenses/er-1', '/finance/expenses/:id', <ExpenseReportDetailPage />);

    await user.click(screen.getByRole('button', { name: 'Mark Paid' }));
    expect(within(await screen.findByRole('dialog')).getByText(LINE_OVER)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark as paid' }));

    await waitFor(() => expect(markErPaid).toHaveBeenCalledWith('er-1'));
    expect(toastPlain).toHaveBeenCalledWith(GRANT_OVER, expect.objectContaining({ icon: '⚠️' }));
  });
});
