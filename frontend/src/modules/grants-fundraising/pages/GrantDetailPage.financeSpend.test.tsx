/**
 * Grant spending through Finance, on the grant detail page: the amount Finance
 * has reserved on a line, the spending Finance recorded (linked to its
 * document and read-only here), hand entry behind finance.manage, and a line's
 * posting accounts and class written through Finance's grant-line endpoint.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

let granted = new Set<string>();
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (p: string) => granted.has(p) }),
}));

const updatePosting = vi.fn();
vi.mock('@/modules/finance/services/api', () => ({
  grantAccountsService: { updatePosting: (...args: unknown[]) => updatePosting(...args) as unknown },
}));

const refreshApplication = vi.fn();
let currentApplication: Record<string, unknown> = {};
vi.mock('../store/grantsStore', () => ({
  useGrantsStore: () => ({
    currentApplication,
    isLoading: false,
    error: null,
    fetchApplication: () => Promise.resolve(),
    refreshApplication,
    addBudgetItem: vi.fn(),
    addExpenditure: vi.fn(),
    addComplianceTask: vi.fn(),
    updateComplianceTask: vi.fn(),
    addGrantNote: vi.fn(),
  }),
}));

import GrantDetailPage from './GrantDetailPage';

const LINE = {
  id: 'line-1',
  applicationId: 'app-1',
  category: 'equipment',
  description: 'SCBA packs',
  amountBudgeted: '1000.00',
  amountSpent: '300.00',
  amountCommitted: '250.00',
  amountRemaining: '450.00',
  federalShare: null,
  localMatch: null,
  notes: null,
  sortOrder: 0,
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-06-01T00:00:00Z',
  overspentBy: null,
  qbAccountName: 'Grant Expense:Equipment',
  qbOffsetAccountName: 'Operating Checking',
  functionalClass: null,
};

function expenditure(overrides: Record<string, unknown>) {
  return {
    id: 'exp-manual',
    applicationId: 'app-1',
    budgetItemId: 'line-1',
    description: 'County-paid cylinders',
    amount: '100.00',
    expenditureDate: '2026-09-15',
    vendor: null,
    invoiceNumber: null,
    receiptUrl: null,
    paymentMethod: null,
    approvedBy: null,
    approvalDate: null,
    notes: null,
    createdBy: null,
    createdAt: '2026-09-15T00:00:00Z',
    updatedAt: '2026-09-15T00:00:00Z',
    source: 'manual',
    financeEntityType: null,
    financeEntityId: null,
    financeDocumentId: null,
    financeDocumentNumber: null,
    ...overrides,
  };
}

function application() {
  return {
    id: 'app-1',
    grantProgramName: 'AFG',
    grantAgency: 'FEMA',
    applicationStatus: 'active',
    amountRequested: '1000',
    amountAwarded: '1000',
    matchAmount: null,
    priority: 'medium',
    budgetItems: [LINE],
    expenditures: [
      expenditure({}),
      expenditure({
        id: 'exp-pr',
        description: 'SCBA packs, first delivery',
        source: 'finance',
        financeEntityType: 'purchase_request',
        financeEntityId: 'pr-1',
        financeDocumentId: 'pr-1',
        financeDocumentNumber: 'PR-2026-0007',
      }),
      expenditure({
        id: 'exp-line',
        description: 'Mileage to the vendor',
        source: 'finance',
        financeEntityType: 'expense_line',
        financeEntityId: 'line-in-report',
        financeDocumentId: 'report-1',
        financeDocumentNumber: 'ER-2026-0003',
      }),
    ],
    complianceTasks: [],
    grantNotes: [],
  };
}

function renderPage() {
  return render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={['/grants/applications/app-1']}>
        <Routes>
          <Route path="/grants/applications/:id" element={<GrantDetailPage />} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );
}

const FUNDRAISING_ONLY = ['fundraising.view', 'fundraising.manage'];
const TREASURER = ['fundraising.view', 'fundraising.manage', 'finance.view', 'finance.manage'];

describe('GrantDetailPage — spending through Finance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updatePosting.mockReset();
    updatePosting.mockImplementation((lineId: string, body: Record<string, unknown>) =>
      Promise.resolve({ id: lineId, name: LINE.description, category: LINE.category, ...body })
    );
    refreshApplication.mockReset();
    refreshApplication.mockResolvedValue(undefined);
    currentApplication = application();
    granted = new Set(FUNDRAISING_ONLY);
  });

  describe('budget tab', () => {
    it('shows the amount Finance has reserved and the server-computed remaining', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole('button', { name: 'Budget', exact: true }));

      const headers = screen.getAllByRole('columnheader').map((th) => th.textContent);
      const row = screen.getByRole('row', { name: /SCBA packs/ });
      const cells = within(row).getAllByRole('cell');
      const cellUnder = (header: string) => cells[headers.indexOf(header)];
      expect(headers.indexOf('Reserved')).toBe(headers.indexOf('Budgeted') + 1);
      expect(cellUnder('Reserved')).toHaveTextContent('$250.00');
      expect(cellUnder('Remaining')).toHaveTextContent('$450.00');
    });

    it('offers no posting controls without finance.manage', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole('button', { name: 'Budget', exact: true }));

      expect(screen.queryByRole('button', { name: /Posting accounts for/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: /Expense classification/ })).not.toBeInTheDocument();
    });

    it('saves a line’s posting accounts with the typed values, a cleared one as null', async () => {
      granted = new Set(TREASURER);
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole('button', { name: 'Budget', exact: true }));
      await user.click(screen.getByRole('button', { name: 'Posting accounts for SCBA packs' }));

      const dialog = screen.getByRole('dialog');
      const postsTo = within(dialog).getByLabelText(/Posts to/);
      expect(postsTo).toHaveValue('Grant Expense:Equipment');
      await user.clear(postsTo);
      await user.type(postsTo, 'Grant Expense:Breathing Air');
      await user.clear(within(dialog).getByLabelText(/Paid from/));
      await user.click(within(dialog).getByRole('button', { name: 'Save accounts' }));

      expect(updatePosting).toHaveBeenCalledWith('line-1', {
        qbAccountName: 'Grant Expense:Breathing Air',
        qbOffsetAccountName: null,
      });
      expect(refreshApplication).toHaveBeenCalledWith('app-1');
    });

    it('saves a line’s class the moment it is chosen, outside any dialog', async () => {
      granted = new Set(TREASURER);
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole('button', { name: 'Budget', exact: true }));

      const select = screen.getByRole('combobox', { name: 'Expense classification for SCBA packs' });
      expect(select).toHaveDisplayValue('Not classified');
      await user.selectOptions(select, 'program');

      expect(updatePosting).toHaveBeenCalledWith('line-1', { functionalClass: 'program' });
      expect(refreshApplication).toHaveBeenCalledWith('app-1');
    });
  });

  describe('expenditures tab', () => {
    it('gives a fundraising-only manager no way to enter or change spending by hand', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole('button', { name: 'Expenditures', exact: true }));

      expect(screen.queryByRole('button', { name: /Record Expenditure/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Edit expenditure/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Delete expenditure/ })).not.toBeInTheDocument();
    });

    it('links a Finance row to its document and leaves it read-only', async () => {
      granted = new Set(TREASURER);
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole('button', { name: 'Expenditures', exact: true }));

      expect(screen.getByRole('button', { name: /Record Expenditure/ })).toBeInTheDocument();

      const prRow = screen.getByRole('row', { name: /SCBA packs, first delivery/ });
      expect(within(prRow).getByRole('link', { name: 'PR-2026-0007' })).toHaveAttribute(
        'href',
        '/finance/purchase-requests/pr-1'
      );
      expect(within(prRow).queryByRole('button', { name: /Edit expenditure/ })).not.toBeInTheDocument();
      expect(within(prRow).queryByRole('button', { name: /Delete expenditure/ })).not.toBeInTheDocument();

      const lineRow = screen.getByRole('row', { name: /Mileage to the vendor/ });
      expect(within(lineRow).getByRole('link', { name: 'ER-2026-0003' })).toHaveAttribute(
        'href',
        '/finance/expenses/report-1'
      );

      const manualRow = screen.getByRole('row', { name: /County-paid cylinders/ });
      expect(within(manualRow).getByText('Recorded outside Finance')).toBeInTheDocument();
      expect(
        within(manualRow).getByRole('button', { name: 'Edit expenditure County-paid cylinders' })
      ).toBeInTheDocument();
      expect(
        within(manualRow).getByRole('button', { name: 'Delete expenditure County-paid cylinders' })
      ).toBeInTheDocument();
    });
  });
});
