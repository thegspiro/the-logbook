/**
 * Workflow review W65: issuing and voiding a check.
 *
 * - A refused issue said only "Failed to issue check", hiding the reason (the
 *   treasurer had raised the check, so separation of duties refused it).
 * - Void acted on one tap, though it is final and reverses the spending.
 * - A payee ending in a full stop ("Valley Fuel Co.") read "Co.." in the
 *   issue dialog.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import { createMockApiError } from '@/test/utils';

const { storeState, issue, voidCheck, fetchCheckRequest, toastError, toastSuccess } = vi.hoisted(() => {
  const state: { current: Record<string, unknown> } = { current: {} };
  return {
    storeState: state,
    issue: vi.fn(),
    voidCheck: vi.fn(),
    fetchCheckRequest: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
  };
});

vi.mock('../store/financeStore', () => ({
  useFinanceStore: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(storeState.current) : storeState.current,
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => toastSuccess(...args) as unknown,
    error: (...args: unknown[]) => toastError(...args) as unknown,
  },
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
  // The detail pages ask whether the payment went to QuickBooks Online; it did not.
  quickBooksOnlineService: { postings: () => Promise.resolve([]) },
  checkRequestService: {
    issue: (...args: unknown[]) => issue(...args) as unknown,
    void: (...args: unknown[]) => voidCheck(...args) as unknown,
  },
  functionalClassService: { setCheckRequest: vi.fn() },
  advanceService: { get: vi.fn(), deleteReturn: vi.fn() },
  approvalService: { manualApprove: vi.fn(), manualDeny: vi.fn() },
}));

import CheckRequestDetailPage from './CheckRequestDetailPage';

const renderPage = (status: string, extra: Record<string, unknown> = {}) => {
  storeState.current = {
    selectedCheckRequest: {
      id: 'cr-1',
      organizationId: 'org-1',
      fiscalYearId: 'fy-1',
      requestNumber: 'CK-2026-0001',
      payeeName: 'Valley Fuel Co.',
      amount: '612.40',
      status,
      requestedBy: 'u-treasurer',
      // Issuing waits on the receipt (owner decision 2026-11-01); this one has it.
      receiptDocumentId: 'doc-1',
      receiptFileUrl: '/api/v1/finance/check-requests/cr-1/receipt',
      receiptRequired: true,
      approvalSteps: [],
      // Whether the viewer may issue it is the backend's answer (canIssue);
      // these tests are about the dialog, so the server says yes.
      canIssue: status === 'approved',
      createdAt: '2026-10-14T16:52:00Z',
      ...extra,
      updatedAt: '2026-10-14T16:52:00Z',
      ...extra,
    },
    isLoading: false,
    error: null,
    fetchCheckRequest,
    submitCheckRequest: vi.fn(),
  };
  return render(
    <MemoryRouter initialEntries={['/finance/check-requests/cr-1']}>
      <ConfirmProvider>
        <Routes>
          <Route path="/finance/check-requests/:id" element={<CheckRequestDetailPage />} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );
};

describe('Issuing and voiding a check (W65)', () => {
  beforeEach(() => {
    for (const mock of [issue, voidCheck, fetchCheckRequest, toastError, toastSuccess]) mock.mockReset();
    issue.mockResolvedValue({});
    voidCheck.mockResolvedValue({});
  });

  it("shows the server's reason when issuing is refused", async () => {
    issue.mockRejectedValue(createMockApiError('You cannot issue your own check request.', 400));
    const user = userEvent.setup();
    renderPage('approved');

    await user.click(screen.getByRole('button', { name: 'Issue Check' }));
    await user.type(screen.getByLabelText('Check number'), '10452');
    await user.click(screen.getByRole('button', { name: 'Issue check' }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(expect.stringContaining('issue your own check request'))
    );
  });

  it('does not double the full stop after a payee that ends in one', async () => {
    const user = userEvent.setup();
    renderPage('approved');

    await user.click(screen.getByRole('button', { name: 'Issue Check' }));
    expect(await screen.findByText(/CK-2026-0001 will be marked as issued/)).toBeInTheDocument();
    // The name and the full stop are separate nodes, so read the dialog whole.
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/Co\.\./);
  });

  it('asks before voiding, and keeps the check when told to', async () => {
    const user = userEvent.setup();
    renderPage('issued');

    await user.click(screen.getByRole('button', { name: 'Void Request' }));
    expect(await screen.findByText(/This cannot be undone/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep it' }));

    expect(voidCheck).not.toHaveBeenCalled();
  });

  it('voids once confirmed, and shows a refusal in its own words', async () => {
    voidCheck.mockRejectedValue(createMockApiError('Only issued checks can be voided', 400));
    const user = userEvent.setup();
    renderPage('issued');

    await user.click(screen.getByRole('button', { name: 'Void Request' }));
    await user.click(await screen.findByRole('button', { name: 'Void check' }));

    await waitFor(() => expect(voidCheck).toHaveBeenCalledWith('cr-1'));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('Only issued checks')));
  });

  it.each([
    ['a budget line', { budgetId: 'b-1' }, "its amount taken off the budget line's spending"],
    ['a grant', { grantBudgetItemId: 'g-1' }, 'its amount taken off the grant'],
    [
      'a grant with a cover line',
      { grantBudgetItemId: 'g-1', coverPortion: '50.00' },
      "its amount taken off the grant and its cover line's spending",
    ],
    ['nothing', {}, 'will be marked as voided. This cannot be undone.'],
    ['a member, as an advance', { isAdvance: true }, 'The member no longer has to account for it.'],
  ])('says what voiding a check charged to %s takes back', async (_what, extra, words) => {
    const user = userEvent.setup();
    renderPage('issued', extra);
    await user.click(screen.getByRole('button', { name: 'Void Request' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(words);
  });

  it('does not say a budget line gets money back when the check was charged to a grant', async () => {
    const user = userEvent.setup();
    renderPage('issued', { grantBudgetItemId: 'g-1' });
    await user.click(screen.getByRole('button', { name: 'Void Request' }));
    expect(await screen.findByRole('dialog')).not.toHaveTextContent("off the budget line's");
  });
});

describe('What the page offers is what the server decided (pitfall #29)', () => {
  beforeEach(() => {
    for (const mock of [issue, voidCheck, fetchCheckRequest, toastError, toastSuccess]) mock.mockReset();
  });

  it('offers no Issue Check on an approved request the server says this viewer may not issue', () => {
    // The officer who raised this advance for a member: issue_check refuses them.
    renderPage('approved', { isAdvance: true, requestedBy: 'u-alice', raisedBy: 'u-treasurer', canIssue: false });

    expect(screen.queryByRole('button', { name: 'Issue Check' })).not.toBeInTheDocument();
  });

  it('names who raised an advance for whom while it still waits for approval', () => {
    renderPage('pending_approval', {
      isAdvance: true,
      requestedBy: 'u-alice',
      raisedBy: 'u-treasurer',
      raisedByName: 'Tess Treasurer',
      advanceHolderName: 'Alice Member',
    });

    expect(screen.getByText('Raised by Tess Treasurer for Alice Member, who holds the advance.')).toBeInTheDocument();
  });

  it('names no raiser on an advance the member raised themselves', () => {
    renderPage('pending_approval', { isAdvance: true, raisedBy: null });

    expect(screen.queryByText(/Raised by/)).not.toBeInTheDocument();
  });
});

describe('Payee address', () => {
  it('keeps the lines it was typed on', () => {
    renderPage('approved', { payeeAddress: '100 Example Street\nOakville, IL 60000' });
    // The address is typed in a textarea, one line per line of the envelope;
    // collapsing the newline ran street and town together.
    expect(screen.getByText(/100 Example Street/)).toHaveClass('whitespace-pre-line');
  });
});
