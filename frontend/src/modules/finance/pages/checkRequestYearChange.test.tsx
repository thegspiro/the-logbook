/**
 * App review B20 pass 7: a budget line belongs to one fiscal year.
 *
 * The check request form's budget box is registered with react-hook-form.
 * Choosing another year removed the first year's lines from the box, which
 * then read "No budget linked", but no change event fired, so the form kept
 * the first year's line and sent it with the second year: the check was
 * charged to a line the requester could no longer see.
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
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (
    selector: (s: {
      checkPermission: (p: string) => boolean;
      user: { id: string; full_name: string; username: string };
    }) => unknown
  ) =>
    selector({
      checkPermission: () => false,
      user: { id: 'u-alice', full_name: 'Alice Member', username: 'alice' },
    }),
}));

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
    budgetOptions: [{ id: 'b-2026', categoryName: 'Apparatus 2026', stationName: null, remaining: '100.00' }],
    fiscalYearsLoaded: true,
  },
  'fy-2': {
    fiscalYears,
    budgetOptions: [{ id: 'b-2027', categoryName: 'Apparatus 2027', stationName: null, remaining: '100.00' }],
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
vi.mock('../services/api', () => ({
  // The forms' "Paid from grant" picker; no open grant here.
  grantLinesService: { list: () => Promise.resolve([]) },
  advanceService: { list: () => Promise.resolve([]), holders: () => Promise.resolve([]) },
  financeSettingsService: { get: () => Promise.reject(new Error('not needed')) },
  approvalChainService: { routePreview: () => Promise.reject(new Error('not needed')) },
}));

import CheckRequestFormPage from './CheckRequestFormPage';

const renderForm = () =>
  render(
    <MemoryRouter initialEntries={['/finance/check-requests/new']}>
      <ConfirmProvider>
        <Routes>
          <Route path="/finance/check-requests/new" element={<CheckRequestFormPage />} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );

describe('the check request form, when the fiscal year changes', () => {
  beforeEach(() => {
    storeState = { createCheckRequest: vi.fn().mockResolvedValue({ id: 'cr-1' }) };
  });

  it('does not charge the line chosen for the previous year', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.selectOptions(screen.getByLabelText('Fiscal Year *'), 'fy-1');
    await user.selectOptions(screen.getByLabelText('Budget'), 'b-2026');
    await user.selectOptions(screen.getByLabelText('Fiscal Year *'), 'fy-2');
    await user.type(screen.getByLabelText('Payee Name *'), 'Hose Supply Co');
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '250' } });
    await user.click(screen.getByRole('button', { name: /Create Check Request/ }));

    const create = storeState.createCheckRequest as ReturnType<typeof vi.fn>;
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    const payload = create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.fiscalYearId).toBe('fy-2');
    expect(payload).not.toHaveProperty('budgetId');
  });
});
