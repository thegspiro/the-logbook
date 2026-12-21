/**
 * Each request detail page names the line covering a grant overrun and the
 * owner's decision on it, as the detail response carries them
 * (`coverBudgetName`, `coverApproval`). The final review found the backend
 * never wrote either and only the item itself was tested, with hand-built
 * props; these render the pages from a response-shaped record.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';

let storeState: Record<string, unknown> = {};
vi.mock('../store/financeStore', () => ({
  useFinanceStore: () => storeState,
}));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../services/api', () => ({
  approvalService: { manualApprove: vi.fn(), manualDeny: vi.fn() },
  purchaseRequestService: {},
  checkRequestService: {},
}));

import { useAuthStore } from '@/stores/authStore';
import PurchaseRequestDetailPage from './PurchaseRequestDetailPage';
import CheckRequestDetailPage from './CheckRequestDetailPage';

const base = {
  id: 'rec-1',
  organizationId: 'org-1',
  fiscalYearId: 'fy-1',
  createdAt: '2026-12-01T12:00:00Z',
  updatedAt: '2026-12-01T12:00:00Z',
  status: 'pending_approval',
  approvalSteps: [] as unknown[],
  requestedBy: 'requester-1',
  grantBudgetItemId: 'g-1',
  grantTitle: 'AFG 2026',
  grantLineName: 'Equipment',
  coverBudgetId: 'b-1',
  coverBudgetName: 'Operations › Gear',
};

const approval = (over: Record<string, unknown>) => ({
  id: 'ca-1',
  status: 'pending',
  entityType: 'purchase_request',
  entityId: 'rec-1',
  coverBudgetId: 'b-1',
  actedBy: null,
  actedAt: null,
  reason: null,
  overridden: false,
  ...over,
});

const pages = [
  {
    name: 'purchase request',
    path: '/finance/purchase-requests/:id',
    url: '/finance/purchase-requests/rec-1',
    Page: PurchaseRequestDetailPage,
    state: (over: Record<string, unknown>) => ({
      selectedPurchaseRequest: {
        ...base,
        requestNumber: 'PR-2026-0001',
        title: 'Hose couplings',
        estimatedAmount: '1200.00',
        priority: 'normal',
        ...over,
      },
      fetchPurchaseRequest: vi.fn(),
      submitPurchaseRequest: vi.fn(),
    }),
  },
  {
    name: 'check request',
    path: '/finance/check-requests/:id',
    url: '/finance/check-requests/rec-1',
    Page: CheckRequestDetailPage,
    state: (over: Record<string, unknown>) => ({
      selectedCheckRequest: {
        ...base,
        requestNumber: 'CK-2026-0001',
        payeeName: 'Acme Supply',
        amount: '450.00',
        ...over,
      },
      fetchCheckRequest: vi.fn(),
      submitCheckRequest: vi.fn(),
    }),
  },
];

describe.each(pages)('$name detail page', ({ path, url, Page, state }) => {
  const renderWith = (over: Record<string, unknown> = {}) => {
    storeState = { isLoading: false, error: null, ...state(over) };
    return render(
      <ConfirmProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path={path} element={<Page />} />
          </Routes>
        </MemoryRouter>
      </ConfirmProvider>
    );
  };

  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'requester-1', permissions: ['finance.request'] } as never });
  });

  it('names the cover line and says it waits on the owner', () => {
    renderWith({ coverApproval: approval({}) });
    expect(screen.getByText('Covered by')).toBeInTheDocument();
    expect(screen.getByText('Operations › Gear')).toBeInTheDocument();
    expect(screen.getByText("Waiting on the line's owner")).toBeInTheDocument();
  });

  it("shows the owner's reason for a refusal", () => {
    renderWith({
      status: 'denied',
      coverApproval: approval({ status: 'denied', reason: 'Not from that line', actedAt: '2026-12-02T12:00:00Z' }),
    });
    expect(screen.getByText('Refused by the line’s owner: Not from that line')).toBeInTheDocument();
  });

  it('says an approved cover was approved', () => {
    renderWith({ coverApproval: approval({ status: 'approved', actedAt: '2026-12-02T12:00:00Z' }) });
    expect(screen.getByText('Approved by the line’s owner')).toBeInTheDocument();
  });

  it('says a cover closed with its cancelled request in words', () => {
    renderWith({ status: 'cancelled', coverApproval: approval({ status: 'cancelled' }) });
    expect(screen.getByText('Closed when the request was cancelled')).toBeInTheDocument();
  });

  it('shows no cover item for a request that names none', () => {
    renderWith({ coverBudgetId: null, coverBudgetName: null });
    expect(screen.queryByText('Covered by')).not.toBeInTheDocument();
  });
});
