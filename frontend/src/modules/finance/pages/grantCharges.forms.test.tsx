/**
 * "Paid from grant" on the three Finance forms. A grant line is the only
 * charge a document or line carries: choosing one hides and clears the
 * budget line and the restricted fund, since the server refuses a payload
 * with both. A create omits a blank grant line; an update sends it as null so
 * clearing it persists (CLAUDE.md pitfall #1). A grant picked with no line is
 * refused on save, on the line select, rather than saved as no grant.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import type { ExpenseLineItem, GrantChargeOption } from '../types';

let storeState: Record<string, unknown> = {};
vi.mock('../store/financeStore', () => ({
  useFinanceStore: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(storeState) : storeState,
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('@/utils/dateFormatting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/dateFormatting')>()),
  getTodayLocalDate: () => '2026-12-10',
}));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: () => boolean; user: { id: string } }) => unknown) =>
    selector({ checkPermission: () => false, user: { id: 'u-1' } }),
}));

// One object per hook for every render: the forms re-seed from these lists
// whenever their identity changes.
const formOptions = {
  fiscalYears: [{ id: 'fy-1', name: 'FY2026', status: 'active' }],
  budgetOptions: [{ id: 'b-1', categoryName: 'Apparatus' }],
  fiscalYearsLoaded: true,
};
vi.mock('../hooks/useRequestFormOptions', () => ({
  useRequestFormOptions: () => formOptions,
  budgetOptionLabel: (option: { categoryName: string }) => option.categoryName,
  selectableBudgetOptions: (options: unknown[]) => options,
}));
const fundOptions = {
  funds: [{ campaignId: 'c-engine', name: 'Engine fund', purpose: null, available: '5000.00' }],
  mode: 'warn',
};
vi.mock('../hooks/useFundOptions', () => ({ useFundOptions: () => fundOptions }));
const GRANTS: GrantChargeOption[] = [
  { grantId: 'g-afg', grantTitle: 'AFG 2026', lines: [{ id: 'l-scba', name: 'SCBA packs', category: 'equipment' }] },
];
vi.mock('../hooks/useGrantLineOptions', () => ({
  useGrantLineOptions: () => ({ grants: GRANTS, loadFailed: false, retry: () => undefined }),
}));
vi.mock('../hooks/useLateLineWarning', () => ({ useLateLineWarning: () => () => null }));
vi.mock('../hooks/useMileageRate', () => ({ useMileageRate: () => ({ rate: null, loaded: true }) }));

const { updatePurchaseRequest, addLineItem, updateLineItem, isShort } = vi.hoisted(() => ({
  isShort: vi.fn(),
  updatePurchaseRequest: vi.fn(),
  addLineItem: vi.fn(),
  updateLineItem: vi.fn(),
}));
vi.mock('../services/api', () => ({
  grantCoverService: {
    isShort: (...args: unknown[]) => isShort(...args) as unknown,
    coverLines: () => Promise.resolve([{ id: 'b-cover', name: 'Operations › Supplies', categoryName: 'Supplies' }]),
  },
  advanceService: { list: () => Promise.resolve([]), holders: () => Promise.resolve([]) },
  financeSettingsService: { get: () => Promise.reject(new Error('not needed')) },
  approvalChainService: { routePreview: () => Promise.reject(new Error('not needed')) },
  purchaseRequestService: {
    update: (...args: unknown[]) => updatePurchaseRequest(...args) as unknown,
    cancel: vi.fn(),
  },
  expenseReportService: {
    addLineItem: (...args: unknown[]) => addLineItem(...args) as unknown,
    updateLineItem: (...args: unknown[]) => updateLineItem(...args) as unknown,
  },
}));

import PurchaseRequestFormPage from './PurchaseRequestFormPage';
import CheckRequestFormPage from './CheckRequestFormPage';
import ExpenseReportFormPage from './ExpenseReportFormPage';
import { ExpenseLineDialog } from '../components/ExpenseLineDialog';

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

const GRANT_LINE_REQUIRED = "Choose the grant's budget line, or choose Not paid from a grant";

const chooseGrantOnly = async (user: UserEvent) => {
  await user.selectOptions(screen.getByLabelText('Paid from grant'), 'g-afg');
};

const expectLineRefused = async () => {
  await waitFor(() =>
    expect(screen.getByLabelText('Grant budget line')).toHaveAccessibleDescription(GRANT_LINE_REQUIRED)
  );
};

const chooseGrantLine = async (user: UserEvent) => {
  await user.selectOptions(screen.getByLabelText('Paid from grant'), 'g-afg');
  await user.selectOptions(screen.getByLabelText('Grant budget line'), 'l-scba');
};

beforeEach(() => {
  sessionStorage.clear();
  isShort.mockReset();
  isShort.mockResolvedValue(false);
  updatePurchaseRequest.mockReset();
  updatePurchaseRequest.mockResolvedValue({ id: 'pr-1' });
  addLineItem.mockReset();
  addLineItem.mockResolvedValue({ id: 'li-new' });
  updateLineItem.mockReset();
  updateLineItem.mockResolvedValue({ id: 'li-1' });
});

describe('the purchase request form', () => {
  let createPurchaseRequest: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    createPurchaseRequest = vi.fn().mockResolvedValue({ id: 'pr-new' });
    storeState = {
      isLoading: false,
      selectedPurchaseRequest: null,
      fetchPurchaseRequest: vi.fn(),
      createPurchaseRequest,
    };
  });

  it('hides and clears the budget line and fund once a grant line is chosen, and charges the grant', async () => {
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', <PurchaseRequestFormPage />);

    await user.selectOptions(screen.getByLabelText('Budget'), 'b-1');
    await user.selectOptions(screen.getByLabelText('Restricted fund'), 'c-engine');
    await chooseGrantLine(user);

    expect(screen.queryByLabelText('Budget')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Restricted fund')).not.toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('Brief title for the purchase'), 'SCBA packs');
    const amount = screen.getByPlaceholderText('0.00');
    await user.clear(amount);
    await user.type(amount, '400');
    await user.click(screen.getByRole('button', { name: /Save draft/ }));

    await waitFor(() => expect(createPurchaseRequest).toHaveBeenCalled());
    const payload = createPurchaseRequest.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.grantBudgetItemId).toBe('l-scba');
    expect(payload).not.toHaveProperty('budgetId');
    expect(payload).not.toHaveProperty('fundCampaignId');
  });

  it('sends the cover line chosen for a short grant line, and omits it otherwise', async () => {
    isShort.mockResolvedValue(true);
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', <PurchaseRequestFormPage />);

    await user.type(screen.getByPlaceholderText('Brief title for the purchase'), 'SCBA packs');
    const amount = screen.getByPlaceholderText('0.00');
    await user.clear(amount);
    await user.type(amount, '400');
    await chooseGrantLine(user);
    await screen.findByRole('option', { name: 'Operations › Supplies' });
    await user.selectOptions(screen.getByLabelText('Cover the difference from'), 'b-cover');
    await user.click(screen.getByRole('button', { name: /Save draft/ }));

    await waitFor(() => expect(createPurchaseRequest).toHaveBeenCalled());
    expect(createPurchaseRequest.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ grantBudgetItemId: 'l-scba', coverBudgetId: 'b-cover' })
    );
  });

  it('omits the cover line when the grant line is not short', async () => {
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', <PurchaseRequestFormPage />);

    await user.type(screen.getByPlaceholderText('Brief title for the purchase'), 'SCBA packs');
    const amount = screen.getByPlaceholderText('0.00');
    await user.clear(amount);
    await user.type(amount, '400');
    await chooseGrantLine(user);
    await user.click(screen.getByRole('button', { name: /Save draft/ }));

    await waitFor(() => expect(createPurchaseRequest).toHaveBeenCalled());
    expect(createPurchaseRequest.mock.calls[0]?.[0]).not.toHaveProperty('coverBudgetId');
  });

  it('sends no grant line when none is chosen', async () => {
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', <PurchaseRequestFormPage />);

    await user.type(screen.getByPlaceholderText('Brief title for the purchase'), 'Ladder');
    const amount = screen.getByPlaceholderText('0.00');
    await user.clear(amount);
    await user.type(amount, '40');
    await user.click(screen.getByRole('button', { name: /Save draft/ }));

    await waitFor(() => expect(createPurchaseRequest).toHaveBeenCalled());
    expect(createPurchaseRequest.mock.calls[0]?.[0]).not.toHaveProperty('grantBudgetItemId');
  });

  it('refuses to save a grant picked with no line, on the line select', async () => {
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', <PurchaseRequestFormPage />);

    await chooseGrantOnly(user);
    await user.type(screen.getByPlaceholderText('Brief title for the purchase'), 'SCBA packs');
    const amount = screen.getByPlaceholderText('0.00');
    await user.clear(amount);
    await user.type(amount, '400');
    await user.click(screen.getByRole('button', { name: /Save draft/ }));

    await expectLineRefused();
    expect(createPurchaseRequest).not.toHaveBeenCalled();
    expect(updatePurchaseRequest).not.toHaveBeenCalled();
  });

  it('says no save is coming while a grant is picked with no line', async () => {
    // The autosave holds a draft whose grant has no line, so "Saving soon…"
    // promised a save that never came.
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', <PurchaseRequestFormPage />);

    await chooseGrantOnly(user);
    await user.type(screen.getByPlaceholderText('Brief title for the purchase'), 'SCBA packs');
    const amount = screen.getByPlaceholderText('0.00');
    await user.clear(amount);
    await user.type(amount, '400');

    expect(await screen.findByText("Choose the grant's budget line to start saving a draft.")).toBeInTheDocument();
    expect(screen.queryByText('Saving soon…')).not.toBeInTheDocument();
  });

  it('lets the member leave, after confirming, with a grant picked and no line', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/finance/purchase-requests/new']}>
        <ConfirmProvider>
          <Routes>
            <Route path="/finance/purchase-requests/new" element={<PurchaseRequestFormPage />} />
            <Route path="/finance/purchase-requests" element={<p>Purchase request list</p>} />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>
    );

    await chooseGrantOnly(user);
    await user.type(screen.getByPlaceholderText('Brief title for the purchase'), 'SCBA packs');
    await user.click(screen.getAllByRole('button', { name: /Back to Purchase Requests/ })[0] ?? document.body);
    await user.click(await screen.findByRole('button', { name: 'Leave' }));

    expect(await screen.findByText('Purchase request list')).toBeInTheDocument();
    expect(createPurchaseRequest).not.toHaveBeenCalled();
    expect(updatePurchaseRequest).not.toHaveBeenCalled();
  });

  it("puts the server's refusal of the grant line on the picker", async () => {
    createPurchaseRequest.mockRejectedValue({
      response: {
        status: 422,
        data: {
          detail: [{ field: 'grant_budget_item_id', message: 'Charge a grant line or a budget line, not both.' }],
        },
      },
    });
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/new', '/finance/purchase-requests/new', <PurchaseRequestFormPage />);

    await chooseGrantLine(user);
    await user.type(screen.getByPlaceholderText('Brief title for the purchase'), 'SCBA packs');
    const amount = screen.getByPlaceholderText('0.00');
    await user.clear(amount);
    await user.type(amount, '400');
    await user.click(screen.getByRole('button', { name: /Save draft/ }));

    await waitFor(() =>
      expect(screen.getByLabelText('Paid from grant')).toHaveAccessibleDescription(
        /Charge a grant line or a budget line, not both\./
      )
    );
  });
});

describe('editing a purchase request charged to a grant', () => {
  beforeEach(() => {
    storeState = {
      isLoading: false,
      fetchPurchaseRequest: vi.fn(),
      createPurchaseRequest: vi.fn(),
      // Submitted, so the form saves explicitly and no autosave runs.
      selectedPurchaseRequest: {
        id: 'pr-1',
        title: 'SCBA packs',
        description: '',
        vendor: '',
        estimatedAmount: '400.00',
        priority: 'medium',
        status: 'submitted',
        budgetId: null,
        fundCampaignId: null,
        grantBudgetItemId: 'l-scba',
        fiscalYearId: 'fy-1',
      },
    };
  });

  const renderEdit = () =>
    renderAt(
      '/finance/purchase-requests/pr-1/edit',
      '/finance/purchase-requests/:id/edit',
      <PurchaseRequestFormPage />
    );

  it('shows the saved grant line in place of the budget line and fund', async () => {
    renderEdit();

    await waitFor(() => expect(screen.getByLabelText('Grant budget line')).toHaveValue('l-scba'));
    expect(screen.queryByLabelText('Budget')).not.toBeInTheDocument();
  });

  it('sends a null grant line when it is cleared, and the budget line chosen instead', async () => {
    const user = userEvent.setup();
    renderEdit();
    await waitFor(() => expect(screen.getByLabelText('Paid from grant')).toHaveValue('g-afg'));

    await user.selectOptions(screen.getByLabelText('Paid from grant'), '');
    await user.selectOptions(screen.getByLabelText('Budget'), 'b-1');
    await user.click(screen.getByRole('button', { name: /Save Changes/ }));

    await waitFor(() => expect(updatePurchaseRequest).toHaveBeenCalled());
    expect(updatePurchaseRequest.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ grantBudgetItemId: null, budgetId: 'b-1', fundCampaignId: null })
    );
  });

  const withSavedCover = () => {
    isShort.mockResolvedValue(true);
    storeState = {
      ...storeState,
      selectedPurchaseRequest: {
        ...(storeState.selectedPurchaseRequest as Record<string, unknown>),
        coverBudgetId: 'b-cover',
      },
    };
  };

  it('keeps the saved cover line while the grant line is still short', async () => {
    withSavedCover();
    const user = userEvent.setup();
    renderEdit();
    await waitFor(() => expect(screen.getByLabelText('Cover the difference from')).toHaveValue('b-cover'));

    await user.click(screen.getByRole('button', { name: /Save Changes/ }));
    await waitFor(() => expect(updatePurchaseRequest).toHaveBeenCalled());
    expect(updatePurchaseRequest.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ grantBudgetItemId: 'l-scba', coverBudgetId: 'b-cover' })
    );
  });

  it('sends a null cover line when the charge moves off the grant line', async () => {
    withSavedCover();
    const user = userEvent.setup();
    renderEdit();
    await waitFor(() => expect(screen.getByLabelText('Cover the difference from')).toHaveValue('b-cover'));

    await user.selectOptions(screen.getByLabelText('Paid from grant'), '');
    await user.selectOptions(screen.getByLabelText('Budget'), 'b-1');
    await user.click(screen.getByRole('button', { name: /Save Changes/ }));
    await waitFor(() => expect(updatePurchaseRequest).toHaveBeenCalled());
    expect(updatePurchaseRequest.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ grantBudgetItemId: null, coverBudgetId: null })
    );
  });

  it('sends the grant line with the budget line and fund cleared', async () => {
    const user = userEvent.setup();
    renderEdit();
    await waitFor(() => expect(screen.getByLabelText('Paid from grant')).toHaveValue('g-afg'));

    await user.click(screen.getByRole('button', { name: /Save Changes/ }));

    await waitFor(() => expect(updatePurchaseRequest).toHaveBeenCalled());
    expect(updatePurchaseRequest.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ grantBudgetItemId: 'l-scba', budgetId: null, fundCampaignId: null })
    );
  });
});

describe('the check request form', () => {
  let createCheckRequest: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    createCheckRequest = vi.fn().mockResolvedValue({ id: 'cr-new' });
    storeState = { createCheckRequest };
  });

  it('sends the cover line chosen for a short grant line', async () => {
    isShort.mockResolvedValue(true);
    const user = userEvent.setup();
    renderAt('/finance/check-requests/new', '/finance/check-requests/new', <CheckRequestFormPage />);

    await user.type(screen.getByLabelText(/Payee Name/), 'Valley Fuel');
    await user.type(screen.getByLabelText(/^Amount/), '200');
    await user.selectOptions(screen.getByLabelText(/Fiscal Year/), 'fy-1');
    await chooseGrantLine(user);
    await screen.findByRole('option', { name: 'Operations › Supplies' });
    await user.selectOptions(screen.getByLabelText('Cover the difference from'), 'b-cover');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => expect(createCheckRequest).toHaveBeenCalled());
    expect(createCheckRequest.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ grantBudgetItemId: 'l-scba', coverBudgetId: 'b-cover' })
    );
  });

  it('hides and clears the budget line and fund once a grant line is chosen, and charges the grant', async () => {
    const user = userEvent.setup();
    renderAt('/finance/check-requests/new', '/finance/check-requests/new', <CheckRequestFormPage />);

    await user.type(screen.getByLabelText(/Payee Name/), 'Valley Fuel');
    await user.type(screen.getByLabelText(/^Amount/), '200');
    await user.selectOptions(screen.getByLabelText(/Fiscal Year/), 'fy-1');
    await user.selectOptions(screen.getByLabelText('Budget'), 'b-1');
    await user.selectOptions(screen.getByLabelText('Restricted fund'), 'c-engine');
    await chooseGrantLine(user);

    expect(screen.queryByLabelText('Budget')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Restricted fund')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => expect(createCheckRequest).toHaveBeenCalled());
    const payload = createCheckRequest.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.grantBudgetItemId).toBe('l-scba');
    expect(payload).not.toHaveProperty('budgetId');
    expect(payload).not.toHaveProperty('fundCampaignId');
  });

  it('refuses to save a grant picked with no line, on the line select', async () => {
    const user = userEvent.setup();
    renderAt('/finance/check-requests/new', '/finance/check-requests/new', <CheckRequestFormPage />);

    await user.type(screen.getByLabelText(/Payee Name/), 'Valley Fuel');
    await user.type(screen.getByLabelText(/^Amount/), '200');
    await user.selectOptions(screen.getByLabelText(/Fiscal Year/), 'fy-1');
    await chooseGrantOnly(user);
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await expectLineRefused();
    expect(createCheckRequest).not.toHaveBeenCalled();
  });

  it('offers no grant line on a cash advance, which charges nothing', async () => {
    const user = userEvent.setup();
    renderAt('/finance/check-requests/new', '/finance/check-requests/new', <CheckRequestFormPage />);

    await chooseGrantLine(user);
    await user.click(screen.getByLabelText(/This is a cash advance/));

    expect(screen.queryByLabelText('Paid from grant')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/Payee Name/), 'Me');
    await user.type(screen.getByLabelText(/^Amount/), '200');
    await user.selectOptions(screen.getByLabelText(/Fiscal Year/), 'fy-1');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => expect(createCheckRequest).toHaveBeenCalled());
    expect(createCheckRequest.mock.calls[0]?.[0]).not.toHaveProperty('grantBudgetItemId');
  });
});

describe('the expense line dialog', () => {
  const props = { reportId: 'er-1', fiscalYearId: 'fy-1', onSaved: vi.fn(), onClose: vi.fn() };
  const renderDialog = (line?: ExpenseLineItem) =>
    render(
      <MemoryRouter>
        <ConfirmProvider>
          <ExpenseLineDialog {...props} line={line} />
        </ConfirmProvider>
      </MemoryRouter>
    );

  it('hides and clears the budget line and fund once a grant line is chosen, and charges the grant', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(screen.getByLabelText('Description *'), 'SCBA mask');
    await user.type(screen.getByLabelText('Amount *'), '80');
    await user.selectOptions(screen.getByLabelText('Budget line'), 'b-1');
    await user.selectOptions(screen.getByLabelText('Restricted fund'), 'c-engine');
    await chooseGrantLine(user);

    expect(screen.queryByLabelText('Budget line')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Restricted fund')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add line' }));

    await waitFor(() => expect(addLineItem).toHaveBeenCalled());
    const payload = addLineItem.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.grantBudgetItemId).toBe('l-scba');
    expect(payload).not.toHaveProperty('budgetId');
    expect(payload).not.toHaveProperty('fundCampaignId');
  });

  it('refuses to save a grant picked with no line, on the line select', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(screen.getByLabelText('Description *'), 'SCBA mask');
    await user.type(screen.getByLabelText('Amount *'), '80');
    await chooseGrantOnly(user);
    await user.click(screen.getByRole('button', { name: 'Add line' }));

    await expectLineRefused();
    expect(addLineItem).not.toHaveBeenCalled();
  });

  it('sends a null grant line when an edit clears it', async () => {
    const line = {
      id: 'li-1',
      description: 'SCBA mask',
      amount: '80.00',
      dateIncurred: '2026-12-01T12:00:00Z',
      expenseType: 'general',
      grantBudgetItemId: 'l-scba',
    } as ExpenseLineItem;
    const user = userEvent.setup();
    renderDialog(line);

    expect(screen.getByLabelText('Grant budget line')).toHaveValue('l-scba');
    await user.selectOptions(screen.getByLabelText('Paid from grant'), '');
    await user.click(screen.getByRole('button', { name: 'Save line' }));

    await waitFor(() => expect(updateLineItem).toHaveBeenCalled());
    expect(updateLineItem.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ grantBudgetItemId: null, budgetId: null, fundCampaignId: null })
    );
  });
});

describe('the expense report form', () => {
  let createExpenseReport: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    createExpenseReport = vi.fn().mockResolvedValue({ id: 'er-new' });
    storeState = { createExpenseReport };
  });

  it("hides and clears a line's budget line and fund once a grant line is chosen, and charges the grant", async () => {
    const user = userEvent.setup();
    renderAt('/finance/expenses/new', '/finance/expenses/new', <ExpenseReportFormPage />);

    await user.type(screen.getByLabelText(/^Title/), 'SCBA masks');
    await user.click(screen.getByRole('button', { name: /Add Item/ }));
    await user.type(screen.getByLabelText(/^Description \*/), 'SCBA mask');
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '80' } });
    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: '2026-12-01' } });
    await user.selectOptions(screen.getByLabelText('Budget line'), 'b-1');
    await user.selectOptions(screen.getByLabelText('Restricted fund'), 'c-engine');
    await chooseGrantLine(user);

    expect(screen.queryByLabelText('Budget line')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Restricted fund')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => expect(createExpenseReport).toHaveBeenCalled());
    const payload = createExpenseReport.mock.calls[0]?.[0] as { lineItems: Record<string, unknown>[] };
    const line = payload.lineItems[0] ?? {};
    expect(line.grantBudgetItemId).toBe('l-scba');
    expect(line).not.toHaveProperty('budgetId');
    expect(line).not.toHaveProperty('fundCampaignId');
  });

  it("refuses to save a line's grant picked with no line, on that line select", async () => {
    const user = userEvent.setup();
    renderAt('/finance/expenses/new', '/finance/expenses/new', <ExpenseReportFormPage />);

    await user.type(screen.getByLabelText(/^Title/), 'SCBA masks');
    await user.click(screen.getByRole('button', { name: /Add Item/ }));
    await user.type(screen.getByLabelText(/^Description \*/), 'SCBA mask');
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '80' } });
    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: '2026-12-01' } });
    await chooseGrantOnly(user);
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await expectLineRefused();
    expect(createExpenseReport).not.toHaveBeenCalled();
  });
});
