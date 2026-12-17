/**
 * Every member raises their own finance requests (`finance.request`).
 *
 * The pages say what the viewer is looking at — "My Purchase Requests" for a
 * member who sees only their own — and offer only the actions the API will
 * accept from them: "New …" to a requester or the finance office, never to a
 * plain `finance.view` holder (whose save the API refuses), and the finance
 * office's order / receive / pay / issue / void steps to `finance.manage`
 * alone. The forms pick a budget line by name and amount left, from the
 * options endpoint a member can read.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';

let storeState: Record<string, unknown> = {};
vi.mock('../store/financeStore', () => ({
  useFinanceStore: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(storeState) : storeState,
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

let granted = new Set<string>();
const ME = 'u-me';
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: { id: string } }) => unknown) =>
    selector({ checkPermission: (p) => granted.has(p), user: { id: ME } }),
}));

const fiscalYearOptions = vi.fn();
const budgetOptions = vi.fn();
vi.mock('../services/api', () => ({
  // The forms' "Paid from grant" picker; no open grant here.
  grantLinesService: { list: () => Promise.resolve([]) },
  // The detail pages ask whether the payment went to QuickBooks Online; it did not.
  quickBooksOnlineService: { postings: () => Promise.resolve([]) },
  fiscalYearService: { options: () => fiscalYearOptions() as unknown },
  budgetService: { options: (fy: string) => budgetOptions(fy) as unknown },
  purchaseRequestService: {},
  advanceService: { list: () => Promise.resolve([]) },
  fundService: { list: () => Promise.resolve([]) },
  financeSettingsService: {
    get: () =>
      Promise.resolve({
        dualApprovalThreshold: null,
        substantiationMode: 'off',
        substantiationDays: 60,
        fundOverspendMode: 'warn',
      }),
  },
  // A draft's route preview asks for its chain after a debounce; a test that
  // outlives it would otherwise call an export this mock never defined.
  approvalChainService: { routePreview: () => Promise.reject(new Error('not needed')) },
}));

import PurchaseRequestsPage from './PurchaseRequestsPage';
import ExpenseReportsPage from './ExpenseReportsPage';
import CheckRequestsPage from './CheckRequestsPage';
import PurchaseRequestFormPage from './PurchaseRequestFormPage';
import CheckRequestFormPage from './CheckRequestFormPage';
import ExpenseReportFormPage from './ExpenseReportFormPage';
import PurchaseRequestDetailPage from './PurchaseRequestDetailPage';
import CheckRequestDetailPage from './CheckRequestDetailPage';

const renderAt = (path: string, pattern: string, Page: React.FC) =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={pattern} element={<Page />} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

const emptyLists = {
  purchaseRequests: [],
  expenseReports: [],
  checkRequests: [],
  isLoading: false,
  error: null,
  fetchPurchaseRequests: vi.fn(),
  fetchExpenseReports: vi.fn(),
  fetchCheckRequests: vi.fn(),
};

interface ListCase {
  name: string;
  path: string;
  Page: React.FC;
  all: string;
  mine: string;
  button: string;
  /** Who reads every member's records here. */
  orgWide: string;
}

const listCases: ListCase[] = [
  {
    name: 'purchase requests',
    path: '/finance/purchase-requests',
    Page: PurchaseRequestsPage,
    all: 'Purchase Requests',
    mine: 'My Purchase Requests',
    button: 'New Purchase Request',
    orgWide: 'finance.view',
  },
  {
    name: 'expense reports',
    path: '/finance/expenses',
    Page: ExpenseReportsPage,
    all: 'Expense Reports',
    mine: 'My Expense Reports',
    button: 'New Expense Report',
    // Own-only for a finance.view holder too (FIN-5).
    orgWide: 'finance.manage',
  },
  {
    name: 'check requests',
    path: '/finance/check-requests',
    Page: CheckRequestsPage,
    all: 'Check Requests',
    mine: 'My Check Requests',
    button: 'New Check Request',
    orgWide: 'finance.view',
  },
];

describe.each(listCases)('$name list', (c) => {
  beforeEach(() => {
    vi.clearAllMocks();
    granted = new Set();
    storeState = { ...emptyLists };
  });

  it('is titled as the member’s own list and offers New to a requester', () => {
    granted = new Set(['finance.request']);
    renderAt(c.path, c.path, c.Page);

    expect(screen.getByRole('heading', { level: 1, name: c.mine })).toBeInTheDocument();
    expect(screen.getAllByText(c.button).length).toBeGreaterThan(0);
  });

  it('keeps the department-wide title for whoever reads every record', () => {
    granted = new Set(['finance.request', c.orgWide]);
    renderAt(c.path, c.path, c.Page);

    expect(screen.getByRole('heading', { level: 1, name: c.all })).toBeInTheDocument();
  });

  it('does not offer New to a finance.view holder who cannot raise one', () => {
    granted = new Set(['finance.view']);
    renderAt(c.path, c.path, c.Page);

    expect(screen.queryByText(c.button)).not.toBeInTheDocument();
  });
});

// W63: the status filters were 32px and New was 36px at 390px wide.
describe('purchase request list on a phone', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    granted = new Set(['finance.request']);
    storeState = { ...emptyLists };
  });

  it('gives the status filters and New a touch-sized target', () => {
    renderAt('/finance/purchase-requests', '/finance/purchase-requests', PurchaseRequestsPage);

    expect(screen.getByRole('button', { name: 'Draft' })).toHaveClass('touch:min-h-11');
    expect(screen.getByRole('link', { name: 'New Purchase Request' })).toHaveClass('touch:min-h-11');
  });

  // W64 / W65: the same 32px filters and 36px New on the other two lists.
  // New is a link on one and a button on the other; the header's comes first.
  it.each([
    ['/finance/expenses', ExpenseReportsPage, 'link', 'New Expense Report'],
    ['/finance/check-requests', CheckRequestsPage, 'button', 'New Check Request'],
  ] as const)('sizes %s for touch too', (path, Page, role, newLabel) => {
    renderAt(path, path, Page);

    expect(screen.getByRole('button', { name: 'Draft' })).toHaveClass('touch:min-h-11');
    const [headerNew] = screen.getAllByRole(role, { name: newLabel });
    expect(headerNew).toHaveClass('touch:min-h-11');
  });
});

describe('request forms pick a budget line by name and amount left', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fiscalYearOptions.mockReset();
    budgetOptions.mockReset();
    granted = new Set(['finance.request']);
    fiscalYearOptions.mockResolvedValue([{ id: 'fy-1', name: 'FY2026', status: 'active' }]);
    budgetOptions.mockResolvedValue([
      { id: 'b-1', label: 'Training', amountRemaining: '1250.00' },
      { id: 'b-2', label: 'Apparatus (Station 2)', amountRemaining: '80.50' },
    ]);
    storeState = {
      isLoading: false,
      selectedPurchaseRequest: null,
      fetchPurchaseRequest: vi.fn(),
      createPurchaseRequest: vi.fn(),
      createCheckRequest: vi.fn(),
    };
  });

  it('on the purchase request form', async () => {
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', PurchaseRequestFormPage);

    expect(await screen.findByRole('option', { name: 'Training — $1,250.00 remaining' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Apparatus (Station 2) — $80.50 remaining' })).toBeInTheDocument();
    // The active year is chosen for them, and its lines are what was asked for.
    expect(budgetOptions).toHaveBeenCalledWith('fy-1');
  });

  // W63: none of the seven fields was tied to its label.
  it('names every purchase request field by its label', async () => {
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', PurchaseRequestFormPage);

    await screen.findByRole('option', { name: 'Training — $1,250.00 remaining' });
    for (const label of [
      'Title *',
      'Description',
      'Vendor',
      'Estimated Amount *',
      'Priority *',
      'Fiscal Year *',
      'Budget',
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  // W64: only a line's Date was tied to its label.
  it('names every expense report field by its label, line items included', async () => {
    const user = userEvent.setup();
    renderAt('/finance/expenses/new', '/finance/expenses/new', ExpenseReportFormPage);

    await screen.findByRole('option', { name: /FY2026/ });
    await user.click(screen.getByRole('button', { name: 'Add Item' }));
    for (const label of [
      'Title *',
      'Description',
      'Fiscal Year *',
      'Description *',
      'Amount *',
      'Date *',
      'Type *',
      'Merchant',
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  // Forms review F-6, owner decision 2026-11-06: a half-entered expense
  // report survives leaving the page, in this tab only.
  it('restores an expense report from its local draft, lines and budget line included', async () => {
    sessionStorage.clear();
    const user = userEvent.setup();
    const view = renderAt('/finance/expenses/new', '/finance/expenses/new', ExpenseReportFormPage);
    await screen.findByRole('option', { name: /FY2026/ });
    await user.type(screen.getByLabelText('Title *'), 'Conference travel');
    await user.click(screen.getByRole('button', { name: 'Add Item' }));
    await user.type(screen.getByLabelText('Description *'), 'Hotel');
    await user.selectOptions(screen.getByLabelText('Budget line'), 'b-1');
    view.unmount();

    renderAt('/finance/expenses/new', '/finance/expenses/new', ExpenseReportFormPage);
    expect(await screen.findByText('Restored your unsaved draft.')).toBeInTheDocument();
    expect(screen.getByLabelText('Title *')).toHaveValue('Conference travel');
    expect(screen.getByLabelText('Description *')).toHaveValue('Hotel');
    await waitFor(() => expect(screen.getByLabelText('Budget line')).toHaveValue('b-1'));

    await user.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(screen.getByLabelText('Title *')).toHaveValue('');
    expect(screen.queryByLabelText('Description *')).not.toBeInTheDocument();
    sessionStorage.clear();
  });

  it('shows the name alone when the server sends no amount', async () => {
    budgetOptions.mockResolvedValue([
      { id: 'b-1', label: 'Training', amountRemaining: null },
      { id: 'b-2', label: 'Apparatus (Station 2)', amountRemaining: '80.50' },
    ]);
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', PurchaseRequestFormPage);

    expect(await screen.findByRole('option', { name: 'Training' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Apparatus (Station 2) — $80.50 remaining' })).toBeInTheDocument();
  });

  it('on the check request form', async () => {
    renderAt('/finance/check-requests/new', '/finance/check-requests/new', CheckRequestFormPage);

    expect(await screen.findByRole('option', { name: 'FY2026' })).toBeInTheDocument();
    expect(fiscalYearOptions).toHaveBeenCalled();
  });
});

// Owner decision 2026-10-22: a line under an inactive category takes no new
// charges. The picker leaves it out of new choices, but a request already on
// it still shows it, marked.
describe('a budget line under an inactive category', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fiscalYearOptions.mockReset();
    budgetOptions.mockReset();
    granted = new Set(['finance.request']);
    fiscalYearOptions.mockResolvedValue([{ id: 'fy-1', name: 'FY2026', status: 'active' }]);
    budgetOptions.mockResolvedValue([
      { id: 'b-1', label: 'Training', amountRemaining: null, categoryActive: true },
      { id: 'b-3', label: 'Gear', amountRemaining: null, categoryActive: false },
      { id: 'b-4', label: 'Uniforms', amountRemaining: null, categoryActive: false },
    ]);
    storeState = {
      isLoading: false,
      selectedPurchaseRequest: null,
      fetchPurchaseRequest: vi.fn(),
      createPurchaseRequest: vi.fn(),
      createCheckRequest: vi.fn(),
    };
  });

  it('is not offered on a new purchase request', async () => {
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', PurchaseRequestFormPage);

    expect(await screen.findByRole('option', { name: 'Training' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Gear/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Uniforms/ })).not.toBeInTheDocument();
  });

  it('is not offered on a new check request', async () => {
    const user = userEvent.setup();
    renderAt('/finance/check-requests/new', '/finance/check-requests/new', CheckRequestFormPage);

    await screen.findByRole('option', { name: 'FY2026' });
    await user.selectOptions(screen.getByLabelText(/Fiscal Year/), 'fy-1');
    expect(await screen.findByRole('option', { name: 'Training' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Gear/ })).not.toBeInTheDocument();
  });

  it('still shows, marked, as the line a saved request points at', async () => {
    storeState = {
      ...storeState,
      selectedPurchaseRequest: {
        id: 'pr-1',
        fiscalYearId: 'fy-1',
        title: 'Gloves',
        estimatedAmount: '50.00',
        priority: 'medium',
        status: 'submitted',
        budgetId: 'b-3',
      },
    };
    renderAt('/finance/purchase-requests/pr-1/edit', '/finance/purchase-requests/:id/edit', PurchaseRequestFormPage);

    expect(await screen.findByRole('option', { name: 'Gear (inactive category)' })).toBeInTheDocument();
    // Only the saved line: another inactive one is still not a choice.
    expect(screen.queryByRole('option', { name: /Uniforms/ })).not.toBeInTheDocument();
  });
});

describe('detail page actions follow who may take them', () => {
  const pr = {
    id: 'pr-1',
    organizationId: 'org-1',
    fiscalYearId: 'fy-1',
    requestNumber: 'PR-0001',
    title: 'Structure gloves',
    estimatedAmount: '50.00',
    priority: 'medium',
    createdAt: '2026-09-20T15:00:00Z',
    updatedAt: '2026-09-20T15:00:00Z',
    approvalSteps: [],
  };

  const renderPr = (status: string, requestedBy: string) => {
    storeState = {
      selectedPurchaseRequest: { ...pr, status, requestedBy },
      isLoading: false,
      error: null,
      fetchPurchaseRequest: vi.fn(),
      submitPurchaseRequest: vi.fn(),
    };
    renderAt('/finance/purchase-requests/pr-1', '/finance/purchase-requests/:id', PurchaseRequestDetailPage);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    granted = new Set(['finance.request']);
  });

  it('lets a member edit, submit and withdraw their own draft', () => {
    renderPr('draft', ME);

    expect(screen.getByRole('button', { name: /Edit/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit for Approval/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cancel Request/ })).toBeInTheDocument();
  });

  it('offers a member nothing once their request is with the finance office', () => {
    renderPr('received', ME);

    expect(screen.queryByRole('button', { name: /Mark Paid/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cancel Request/ })).not.toBeInTheDocument();
  });

  it('offers a finance viewer nothing on somebody else’s draft', () => {
    granted = new Set(['finance.view', 'finance.request']);
    renderPr('draft', 'u-someone-else');

    expect(screen.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit for Approval/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cancel Request/ })).not.toBeInTheDocument();
  });

  it('still gives the finance office its steps', () => {
    granted = new Set(['finance.view', 'finance.manage']);
    renderPr('received', 'u-someone-else');

    expect(screen.getByRole('button', { name: /Mark Paid/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cancel Request/ })).toBeInTheDocument();
  });

  it('keeps Issue Check from a member, and Void off an unissued check', () => {
    storeState = {
      selectedCheckRequest: {
        ...pr,
        id: 'cr-1',
        requestNumber: 'CR-0001',
        payeeName: 'Hose Co',
        amount: '75.00',
        status: 'approved',
        requestedBy: ME,
      },
      isLoading: false,
      error: null,
      fetchCheckRequest: vi.fn(),
      submitCheckRequest: vi.fn(),
    };
    renderAt('/finance/check-requests/cr-1', '/finance/check-requests/:id', CheckRequestDetailPage);

    expect(screen.queryByRole('button', { name: /Issue Check/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Void/ })).not.toBeInTheDocument();
  });
});
