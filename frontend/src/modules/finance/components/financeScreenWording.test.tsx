/**
 * What the Finance dialogs and cards say, checked against what the server
 * does with the same request. Each of these said something it did not do.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import type { ApprovalChain, BudgetRequest, PurchaseRequest, ReimbursementRequestTypeRecord } from '../types';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

const { api, call } = vi.hoisted(() => {
  const api = {
    markPaid: vi.fn(),
    listTransactions: vi.fn(),
    updateType: vi.fn(),
  };
  const call =
    (fn: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      fn(...args);
  return { api, call };
});
vi.mock('../services/api', () => ({
  budgetRequestService: {},
  budgetService: { listTransactions: call(api.listTransactions) },
  purchaseRequestService: { markPaid: call(api.markPaid) },
}));
vi.mock('../services/reimbursementApi', () => ({
  reimbursementRequestService: {},
  reimbursementTypeService: { update: call(api.updateType) },
}));

import { BudgetRequestDialog } from './BudgetRequestDialog';
import { BudgetTransactionList } from './BudgetTransactionList';
import { MarkPaidDialog } from './MarkPaidDialog';
import { MileageTripLog } from './MileageTripLog';
import { ReimbursementTypeDialog } from './ReimbursementTypeDialog';

const renderIn = (ui: React.ReactElement) =>
  render(
    <MemoryRouter>
      <ConfirmProvider>{ui}</ConfirmProvider>
    </MemoryRouter>
  );

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
});

describe('BudgetRequestDialog on a request already sent to the Treasurer', () => {
  const request = {
    id: 'r-1',
    status: 'submitted',
    lineLabel: 'Hose',
    requestedAmount: '500.00',
    justification: 'Replacement',
  } as BudgetRequest;

  it('does not say the edit is saved as a draft', () => {
    renderIn(
      <BudgetRequestDialog
        fiscalYearId="fy-1"
        fiscalYearName="FY2027"
        target={{ kind: 'edit', request }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).not.toHaveTextContent(/draft/i);
    expect(dialog).toHaveTextContent('It stays submitted, and the Treasurer sees the change once you save it.');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
  });

  it('still says so for a draft', () => {
    renderIn(
      <BudgetRequestDialog
        fiscalYearId="fy-1"
        fiscalYearName="FY2027"
        target={{ kind: 'edit', request: { ...request, status: 'draft' } }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('It is saved as a draft');
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeInTheDocument();
  });
});

describe('MileageTripLog', () => {
  it('shows a rate of a fraction of a cent in full', () => {
    render(<MileageTripLog idPrefix="t" trips={[]} onChange={vi.fn()} rate="0.725" today="2026-10-20" />);
    expect(screen.getByText(/department.s rate of \$0\.725 a mile/)).toBeInTheDocument();
  });

  it('shows a rate in whole cents as money', () => {
    render(<MileageTripLog idPrefix="t" trips={[]} onChange={vi.fn()} rate="0.700" today="2026-10-20" />);
    expect(screen.getByText(/department.s rate of \$0\.70 a mile/)).toBeInTheDocument();
  });
});

describe('MarkPaidDialog', () => {
  it('names the limit an amount is over, rather than saying it is not more than zero', async () => {
    const user = userEvent.setup();
    renderIn(
      <MarkPaidDialog
        purchase={{ id: 'pr-1', requestNumber: 'PR-1', estimatedAmount: '100.00' } as PurchaseRequest}
        onClose={vi.fn()}
        onPaid={vi.fn()}
      />
    );
    const amount = screen.getByLabelText('Amount paid');
    await user.clear(amount);
    await user.type(amount, '99999999999');
    await user.click(screen.getByRole('button', { name: 'Mark paid' }));

    expect(amount).toHaveAccessibleDescription(/no more than \$/);
    expect(api.markPaid).not.toHaveBeenCalled();
  });
});

describe('ReimbursementTypeDialog', () => {
  const chain = {
    id: 'c-1',
    name: 'Training chief',
    appliesTo: 'reimbursement_request',
    isActive: false,
  } as ApprovalChain;
  const existing = {
    id: 't-1',
    name: 'EMT class',
    isActive: true,
    approvalChainId: 'c-1',
    costLines: [],
    documents: [],
    gates: {},
  } as unknown as ReimbursementRequestTypeRecord;

  it('shows a stored chain that was turned off, and what happens instead', () => {
    renderIn(
      <ReimbursementTypeDialog
        existing={existing}
        categories={[]}
        chains={[chain]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    const select = screen.getByLabelText('Approval chain');
    expect(select).toHaveValue('c-1');
    expect(select).toHaveDisplayValue('Training chief (turned off; Default is used)');
  });

  it('does not offer a chain that is off to a type that never had it', () => {
    renderIn(
      <ReimbursementTypeDialog
        existing={{ ...existing, approvalChainId: null }}
        categories={[]}
        chains={[chain]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    expect(screen.queryByRole('option', { name: /Training chief/ })).not.toBeInTheDocument();
  });
});

describe('BudgetTransactionList', () => {
  const list = () => <BudgetTransactionList budgetId="b-1" revision={0} linkRequests linkExpenseReports />;

  it('names every kind of request a line can carry when it has none', async () => {
    api.listTransactions.mockResolvedValue({ items: [], total: 0 });
    renderIn(list());
    expect(
      await screen.findByText(
        'Purchase requests, check requests, expense reports and reimbursement requests charged to this line appear here once they are approved.'
      )
    ).toBeInTheDocument();
  });

  it('offers another try when the list could not be read', async () => {
    const user = userEvent.setup();
    api.listTransactions.mockRejectedValueOnce(new Error('Server is restarting'));
    api.listTransactions.mockResolvedValue({ items: [], total: 0 });
    renderIn(list());
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(await screen.findByText('No transactions yet')).toBeInTheDocument();
  });
});
