/**
 * App review B20 pass 8 (FIN2-48): a budget line belongs to one fiscal year.
 *
 * The purchase request form's budget box is controlled from the form's
 * value. Choosing another year replaced the box's lines with the new year's,
 * so it showed "No budget linked", but the form still held the first year's
 * line and sent it with the second year: the request was charged to a line
 * the requester could no longer see. This is FIN2-28, fixed in the check
 * request form in pass 7.
 *
 * Clearing the line on a year change must not clear a saved request's line
 * when editing loads it: the load sets the year and the line together.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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

// One object per year for every render: the form re-seeds its year whenever
// the list changes, so a fresh object per call would re-render it forever.
const fiscalYears = [
  { id: 'fy-1', name: 'FY2026', status: 'active' },
  { id: 'fy-2', name: 'FY2027', status: 'planning' },
];
const optionsByYear: Record<string, unknown> = {
  '': { fiscalYears, budgetOptions: [], fiscalYearsLoaded: true },
  'fy-1': {
    fiscalYears,
    budgetOptions: [{ id: 'b-2026', categoryName: 'Apparatus 2026' }],
    fiscalYearsLoaded: true,
  },
  'fy-2': {
    fiscalYears,
    budgetOptions: [{ id: 'b-2027', categoryName: 'Apparatus 2027' }],
    fiscalYearsLoaded: true,
  },
};
vi.mock('../hooks/useRequestFormOptions', () => ({
  useRequestFormOptions: (fiscalYearId: string | undefined) => optionsByYear[fiscalYearId ?? ''],
  budgetOptionLabel: (option: { categoryName: string }) => option.categoryName,
  selectableBudgetOptions: (options: unknown[]) => options,
}));
const fundOptions = { funds: [], mode: 'warn' };
vi.mock('../hooks/useFundOptions', () => ({ useFundOptions: () => fundOptions }));

const updateRequest = vi.fn<(id: string, payload: Record<string, unknown>) => Promise<unknown>>();
vi.mock('../services/api', () => ({
  // The forms' "Paid from grant" picker; no open grant here.
  grantLinesService: { list: () => Promise.resolve([]) },
  purchaseRequestService: {
    update: (id: string, payload: Record<string, unknown>) => updateRequest(id, payload),
    cancel: vi.fn(),
  },
  financeSettingsService: { get: () => Promise.reject(new Error('not needed')) },
  approvalChainService: { routePreview: () => Promise.reject(new Error('not needed')) },
}));

import PurchaseRequestFormPage from './PurchaseRequestFormPage';

const renderAt = (path: string) =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/finance/purchase-requests/new" element={<PurchaseRequestFormPage />} />
          <Route path="/finance/purchase-requests/:id/edit" element={<PurchaseRequestFormPage />} />
          <Route path="/finance/purchase-requests/:id" element={<p>Request page</p>} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

const savedRequest = (status: string) => ({
  id: 'pr-1',
  title: 'Hose replacement',
  description: '',
  vendor: '',
  estimatedAmount: '1200.00',
  priority: 'medium',
  status,
  budgetId: 'b-2027',
  fundCampaignId: null,
  fiscalYearId: 'fy-2',
});

describe('the purchase request form, when the fiscal year changes', () => {
  beforeEach(() => {
    updateRequest.mockReset();
    updateRequest.mockResolvedValue({});
    storeState = {
      isLoading: false,
      selectedPurchaseRequest: null,
      fetchPurchaseRequest: vi.fn(),
      createPurchaseRequest: vi.fn().mockResolvedValue({ id: 'pr-new' }),
    };
  });

  it('does not charge the line chosen for the previous year', async () => {
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/new');

    await user.selectOptions(screen.getByLabelText('Fiscal Year *'), 'fy-1');
    await user.selectOptions(screen.getByLabelText('Budget'), 'b-2026');
    await user.selectOptions(screen.getByLabelText('Fiscal Year *'), 'fy-2');
    await user.type(screen.getByLabelText(/^Title/), 'Hose replacement');
    fireEvent.change(screen.getByLabelText('Estimated Amount *'), { target: { value: '250' } });
    await user.click(screen.getByRole('button', { name: /Save Draft/ }));

    const create = storeState.createPurchaseRequest as ReturnType<typeof vi.fn>;
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    const payload = create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.fiscalYearId).toBe('fy-2');
    expect(payload).not.toHaveProperty('budgetId');
  });

  it('keeps a submitted request’s line when editing loads its year', async () => {
    storeState.selectedPurchaseRequest = savedRequest('submitted');
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/pr-1/edit');

    expect(screen.getByLabelText<HTMLSelectElement>('Budget').value).toBe('b-2027');
    await user.click(screen.getByRole('button', { name: /Save Changes/ }));

    await vi.waitFor(() => expect(updateRequest).toHaveBeenCalled());
    expect(updateRequest.mock.calls[0]?.[1]).toMatchObject({ fiscalYearId: 'fy-2', budgetId: 'b-2027' });
  });

  it('keeps a draft’s line when editing loads its year, and saves nothing over it', async () => {
    storeState.selectedPurchaseRequest = savedRequest('draft');
    const user = userEvent.setup();
    renderAt('/finance/purchase-requests/pr-1/edit');

    expect(screen.getByLabelText<HTMLSelectElement>('Budget').value).toBe('b-2027');
    await user.click(screen.getByRole('button', { name: /Save Changes/ }));

    await screen.findByText('Request page');
    for (const call of updateRequest.mock.calls) {
      expect(call[1]).toMatchObject({ budgetId: 'b-2027' });
    }
  });
});
