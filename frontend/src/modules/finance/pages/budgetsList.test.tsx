/**
 * Workflow review W61: the Budgets list.
 *
 * - An overspent line read "100% used · Near limit" here while its own page
 *   said "Over budget": the list summed the bar's capped widths.
 * - Each row's chevron link had no accessible name.
 * - The totals row's Remaining was green even when the lines were overdrawn.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { Budget, BudgetCategory, FiscalYear } from '../types';

const { storeState } = vi.hoisted(() => {
  const state: { current: Record<string, unknown> } = { current: {} };
  return { storeState: state };
});

vi.mock('../store/financeStore', () => ({
  useFinanceStore: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(storeState.current) : storeState.current,
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: { id: string } }) => unknown) =>
    selector({ checkPermission: (p) => p === 'finance.view', user: { id: 'u-me' } }),
}));

import BudgetsPage from './BudgetsPage';

const fiscalYear: FiscalYear = {
  id: 'fy-1',
  organizationId: 'org',
  name: 'FY2026',
  startDate: '2026-01-01T00:00:00Z',
  endDate: '2026-12-31T00:00:00Z',
  status: 'active',
  isLocked: false,
  createdBy: 'u-t',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const category: BudgetCategory = {
  id: 'cat-gear',
  organizationId: 'org',
  name: 'Gear',
  sortOrder: 0,
  isActive: true,
  ownerPositionId: null,
  ownerPositionName: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const overspent: Budget = {
  id: 'b-gear',
  organizationId: 'org',
  fiscalYearId: 'fy-1',
  categoryId: 'cat-gear',
  categoryName: 'Gear',
  amountBudgeted: '1000.00',
  amountSpent: '1200.00',
  amountEncumbered: '100.00',
  stationId: null,
  stationName: null,
  ownerPositionId: null,
  ownerPositionName: null,
  effectiveOwnerPositionId: null,
  effectiveOwnerPositionName: null,
  ownerInherited: false,
  createdBy: 'u-t',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const renderList = () =>
  render(
    <MemoryRouter>
      <BudgetsPage />
    </MemoryRouter>
  );

describe('BudgetsPage list (W61)', () => {
  beforeEach(() => {
    storeState.current = {
      fiscalYears: [fiscalYear],
      budgets: [overspent],
      budgetCategories: [category],
      isLoading: false,
      error: null,
      fetchFiscalYears: vi.fn(),
      fetchBudgets: vi.fn(),
      fetchBudgetCategories: vi.fn(),
    };
  });

  it('reports an overspent line as over budget, with its real percentage', () => {
    renderList();
    expect(screen.getByText('130% used')).toBeInTheDocument();
    expect(screen.getByText('Over budget')).toBeInTheDocument();
    expect(screen.queryByText('Near limit')).not.toBeInTheDocument();
  });

  it('names the row link after the line it opens', () => {
    renderList();
    expect(screen.getByRole('link', { name: 'Open Gear' })).toHaveAttribute('href', '/finance/budgets/b-gear');
    // Both links into the line were 16px tall at 390px wide.
    expect(screen.getByRole('link', { name: 'Open Gear' })).toHaveClass('touch-target-phone');
    expect(screen.getByRole('link', { name: 'Gear' })).toHaveClass('touch:min-h-11');
  });

  it('shows what approved reimbursement requests have planned against a draft year', () => {
    storeState.current = {
      ...storeState.current,
      budgets: [{ ...overspent, amountPlanned: '1200.00' }],
    };
    renderList();
    expect(screen.getByRole('note')).toHaveTextContent(
      "Approved reimbursement requests are planned against this year's lines for $1,200.00"
    );
    expect(screen.getByText('$1,200.00 planned')).toBeInTheDocument();
  });

  it('says nothing of planned costs when there are none', () => {
    renderList();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.queryByText(/planned/)).not.toBeInTheDocument();
  });

  it('shows an overdrawn total in red', () => {
    renderList();
    const totals = screen.getByRole('row', { name: /^Total/ });
    expect(within(totals).getByText('-$300.00')).toHaveClass('text-red-800');
  });

  it('shows cents on a line, its category and the totals', () => {
    storeState.current = {
      ...storeState.current,
      budgets: [{ ...overspent, amountSpent: '99.50', amountEncumbered: '0.75' }],
    };
    renderList();
    const totals = within(screen.getByRole('row', { name: /^Total/ }));
    expect(totals.getByText('$99.50')).toBeInTheDocument();
    expect(totals.getByText('$899.75')).toBeInTheDocument();
    // The tile, the line and the totals row all read the same figure.
    expect(screen.getAllByText('$899.75')).toHaveLength(3);
  });

  it('does not say 0% used of a line with no budget and money spent', () => {
    storeState.current = { ...storeState.current, budgets: [{ ...overspent, amountBudgeted: '0.00' }] };
    renderList();
    expect(screen.queryByText('0% used')).not.toBeInTheDocument();
    expect(screen.getByText('Nothing budgeted')).toBeInTheDocument();
    expect(screen.getByText('Over budget')).toBeInTheDocument();
  });
});
