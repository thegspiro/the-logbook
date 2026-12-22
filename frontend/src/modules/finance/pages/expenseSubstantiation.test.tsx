/**
 * The substantiation deadline on the expense screens.
 *
 * The form warns a member about a line older than the department's deadline
 * while they enter it — advice only; the server grades lines at submission —
 * and the report's own page says which lines were late and whether an approver
 * has confirmed them.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import type { ExpenseLineItem, ExpenseReport } from '../types';

let storeState: Record<string, unknown> = {};
vi.mock('../store/financeStore', () => ({
  useFinanceStore: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(storeState) : storeState,
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('@/utils/dateFormatting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/dateFormatting')>()),
  getTodayLocalDate: () => '2026-10-12',
}));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: { id: string } }) => unknown) =>
    selector({ checkPermission: (p) => p === 'finance.approve', user: { id: 'u-chief' } }),
}));
// One object for every render: the form re-seeds its year whenever the list
// changes, so a fresh array per call would re-render it forever.
const formOptions = {
  fiscalYears: [{ id: 'fy-1', name: 'FY2026', status: 'active' }],
  budgetOptions: [],
  fiscalYearsLoaded: true,
};
// The hook alone is replaced; the picker's label helpers are the real ones.
vi.mock('../hooks/useRequestFormOptions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/useRequestFormOptions')>()),
  useRequestFormOptions: () => formOptions,
}));

const mockGetSettings = vi.fn();
vi.mock('../services/api', () => ({
  // The forms' "Paid from grant" picker; no open grant here.
  grantLinesService: { list: () => Promise.resolve([]) },
  financeSettingsService: { get: (...args: unknown[]) => mockGetSettings(...args) as unknown },
  fundService: { list: () => Promise.resolve([]) },
  advanceService: { list: () => Promise.resolve([]) },
  approvalService: { manualApprove: vi.fn(), manualDeny: vi.fn() },
  expenseReportService: { uploadLineItemReceipt: vi.fn(), downloadLineItemReceipt: vi.fn() },
}));

import ExpenseReportFormPage from './ExpenseReportFormPage';
import ExpenseReportDetailPage from './ExpenseReportDetailPage';
import { ExpenseLineDialog } from '../components/ExpenseLineDialog';

const rules = (substantiationMode: string, substantiationDays = 60) => ({
  dualApprovalThreshold: null,
  substantiationMode,
  substantiationDays,
  fundOverspendMode: 'warn',
});

beforeEach(() => {
  // The expense form keeps a local draft (forms review F-6); one test's lines
  // must not come back as the next test's restored draft.
  sessionStorage.clear();
  mockGetSettings.mockReset();
  mockGetSettings.mockResolvedValue(rules('warn'));
  storeState = { createExpenseReport: vi.fn() };
});

// ============================================
// The form
// ============================================

const renderForm = () =>
  render(
    <MemoryRouter initialEntries={['/finance/expenses/new']}>
      <ConfirmProvider>
        <Routes>
          <Route path="/finance/expenses/new" element={<ExpenseReportFormPage />} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );

const enterDate = async (value: string) => {
  const user = userEvent.setup();
  renderForm();
  await user.click(screen.getByRole('button', { name: /Add Item/ }));
  // Settled before the date goes in, so the warning reads the loaded rule.
  await vi.waitFor(() => expect(mockGetSettings).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText('Date *'), { target: { value } });
};

describe('the expense form', () => {
  it('warns about a line older than the deadline under "warn"', async () => {
    await enterDate('2026-08-12');

    expect(
      await screen.findByText(/More than 60 days ago. An approver will have to confirm this line/)
    ).toBeInTheDocument();
  });

  it('says the report cannot be submitted under "block"', async () => {
    mockGetSettings.mockResolvedValue(rules('block', 30));
    await enterDate('2026-09-11');

    expect(
      await screen.findByText(/More than 30 days ago. The department does not accept expenses this old/)
    ).toBeInTheDocument();
  });

  it('says nothing on the last day of the deadline', async () => {
    await enterDate('2026-08-13');

    expect(screen.queryByText(/More than 60 days ago/)).not.toBeInTheDocument();
  });

  it('warns about a mileage line whose first trip is older than the deadline', async () => {
    // The server dates a logged line by its earliest trip (expense_mileage
    // _incurred), so that is the date the warning has to read.
    mockGetSettings.mockResolvedValue({ ...rules('warn'), mileageRate: '0.700' });
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole('button', { name: /Add Item/ }));
    await vi.waitFor(() => expect(mockGetSettings).toHaveBeenCalled());
    await user.selectOptions(screen.getByLabelText('Type *'), 'mileage');
    await user.click(await screen.findByRole('button', { name: 'Add a trip' }));
    const trip = within(screen.getByRole('group', { name: 'Trip 1' }));
    fireEvent.change(trip.getByLabelText('Date *'), { target: { value: '2026-08-12' } });

    expect(
      await screen.findByText(/More than 60 days ago. An approver will have to confirm this line/)
    ).toBeInTheDocument();
  });

  it('warns in the line dialog when the first trip is older than the deadline', async () => {
    mockGetSettings.mockResolvedValue({ ...rules('warn'), mileageRate: '0.700' });
    const user = userEvent.setup();
    render(<ExpenseLineDialog reportId="er-1" fiscalYearId="fy-1" onClose={vi.fn()} onSaved={vi.fn()} />, {
      wrapper: ConfirmProvider,
    });
    await vi.waitFor(() => expect(mockGetSettings).toHaveBeenCalled());
    await user.selectOptions(screen.getByLabelText('Type *'), 'mileage');
    await user.click(await screen.findByRole('button', { name: 'Add a trip' }));
    const trip = within(screen.getByRole('group', { name: 'Trip 1' }));
    fireEvent.change(trip.getByLabelText('Date *'), { target: { value: '2026-08-12' } });

    expect(
      await screen.findByText(/More than 60 days ago. An approver will have to confirm this line/)
    ).toBeInTheDocument();
  });

  it('says nothing when the rule is off', async () => {
    mockGetSettings.mockResolvedValue(rules('off'));
    await enterDate('2025-01-01');

    expect(screen.queryByText(/days ago/)).not.toBeInTheDocument();
  });
});

// ============================================
// The report's page
// ============================================

const line = (id: string, description: string, substantiatedLate: boolean): ExpenseLineItem => ({
  id,
  expenseReportId: 'er-1',
  description,
  amount: '50.00',
  dateIncurred: '2026-06-01T00:00:00Z',
  expenseType: 'travel',
  createdAt: '2026-09-15T00:00:00Z',
  substantiatedLate,
});

const renderReport = (over: Partial<ExpenseReport>) => {
  storeState = {
    selectedExpenseReport: {
      id: 'er-1',
      organizationId: 'org-1',
      fiscalYearId: 'fy-1',
      reportNumber: 'ER-2026-0007',
      title: 'Conference',
      submittedBy: 'u-alice',
      totalAmount: '100.00',
      status: 'pending_approval',
      lineItems: [line('li-1', 'Hotel', true), line('li-2', 'Parking', false)],
      approvalSteps: [],
      lateLineCount: 1,
      createdAt: '2026-09-15T00:00:00Z',
      updatedAt: '2026-09-15T00:00:00Z',
      ...over,
    },
    isLoading: false,
    error: null,
    fetchExpenseReport: vi.fn(),
  };
  return render(
    <MemoryRouter initialEntries={['/finance/expenses/er-1']}>
      <ConfirmProvider>
        <Routes>
          <Route path="/finance/expenses/:id" element={<ExpenseReportDetailPage />} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );
};

describe("the report's page", () => {
  it('marks the late line and says an approver has to confirm it', () => {
    renderReport({});

    expect(
      screen.getByText('1 line was submitted after the department’s deadline for claiming expenses.')
    ).toBeInTheDocument();
    expect(screen.getByText(/An approver has to confirm reviewing them/)).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Hotel/ })).toHaveTextContent('Submitted late');
    expect(screen.getByRole('row', { name: /Parking/ })).not.toHaveTextContent('Submitted late');
  });

  it('says when an approver confirmed them', () => {
    renderReport({ status: 'approved', lateAcknowledgedAt: '2026-09-20T15:00:00Z' });

    expect(screen.getByText(/An approver confirmed reviewing them on/)).toBeInTheDocument();
  });

  it('says nothing about a report with no late lines', () => {
    renderReport({ lateLineCount: 0, lineItems: [line('li-2', 'Parking', false)] });

    expect(screen.queryByText(/deadline for claiming expenses/)).not.toBeInTheDocument();
  });
});

// The report's page also says how much of the report a cash advance covers;
// it shares this file for the page harness above.
describe('a report that accounts for an advance', () => {
  it('says the rest is reimbursed when the advance covers part of it', () => {
    renderReport({ advanceId: 'adv-1', advanceApplied: '60.00', lateLineCount: 0 });

    expect(
      screen.getByText('$60.00 of this report is covered by the advance; the rest is reimbursed')
    ).toBeInTheDocument();
  });

  it('says nothing is reimbursed when the advance covers all of it', () => {
    renderReport({ advanceId: 'adv-1', advanceApplied: '100.00', lateLineCount: 0 });

    expect(screen.getByText('The advance covers all of this report, so nothing is reimbursed')).toBeInTheDocument();
    expect(screen.queryByText(/the rest is reimbursed/)).not.toBeInTheDocument();
  });
});
