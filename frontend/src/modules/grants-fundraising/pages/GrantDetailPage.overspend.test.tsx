/**
 * GF-7: a grant whose spending exceeds its award shows a warning — the amount
 * comes from the server's `overspentBy`, not from adding up the page — and the
 * expenditures stay recorded.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: () => true }),
}));

let currentApplication: Record<string, unknown> = {};
vi.mock('../store/grantsStore', () => ({
  useGrantsStore: () => ({
    currentApplication,
    isLoading: false,
    error: null,
    fetchApplication: () => Promise.resolve(),
    addBudgetItem: vi.fn(),
    addExpenditure: vi.fn(),
    addComplianceTask: vi.fn(),
    updateComplianceTask: vi.fn(),
    addGrantNote: vi.fn(),
  }),
}));

import GrantDetailPage from './GrantDetailPage';

function application(overrides: Record<string, unknown>) {
  return {
    id: 'app-1',
    grantProgramName: 'AFG',
    grantAgency: 'FEMA',
    applicationStatus: 'active',
    amountRequested: '1000',
    amountAwarded: '1000',
    matchAmount: null,
    priority: 'medium',
    budgetItems: [],
    expenditures: [],
    complianceTasks: [],
    grantNotes: [],
    ...overrides,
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

describe('GrantDetailPage overspend warning', () => {
  beforeEach(() => {
    currentApplication = application({});
  });

  it('warns with the server-reported amount over the award', () => {
    currentApplication = application({ overspentBy: '250.00', totalExpended: '1250.00' });
    renderPage();

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(/\$250\.00 over the \$1,000\.00 awarded/);
    expect(status).toHaveTextContent(/still recorded/i);
  });

  it('shows nothing when spending is within the award', () => {
    currentApplication = application({ overspentBy: null, totalExpended: '400.00' });
    renderPage();

    expect(screen.queryByText(/over the .* awarded/)).not.toBeInTheDocument();
  });

  it("shows the server's total on the Budget tab, with what no line accounts for as Uncharged", async () => {
    currentApplication = application({
      totalExpended: '700.00',
      budgetItems: [
        {
          id: 'line-1',
          category: 'equipment',
          description: 'Hose',
          amountBudgeted: '1000.00',
          amountSpent: '400.00',
          amountCommitted: '0',
          amountRemaining: '600.00',
        },
      ],
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /^Budget/ }));

    expect(screen.getByRole('row', { name: /^Uncharged/ })).toHaveTextContent('$300.00');
    const totals = within(screen.getByRole('row', { name: /^Total/ })).getAllByRole('cell');
    const total = (label: string) => totals.find((cell) => cell.getAttribute('data-label') === label);
    expect(total('Spent')).toHaveTextContent('$700.00');
    expect(total('Remaining')).toHaveTextContent('$300.00');
    expect(screen.getByText('$300.00 charged to no budget line')).toBeInTheDocument();
  });

  it('shows no Uncharged row when the lines account for every dollar', async () => {
    currentApplication = application({
      totalExpended: '0.30',
      budgetItems: ['0.10', '0.20'].map((spent, i) => ({
        id: `line-${i}`,
        category: 'equipment',
        description: `Item ${i}`,
        amountBudgeted: '10.00',
        amountSpent: spent,
        amountCommitted: '0',
        amountRemaining: '9.00',
      })),
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /^Budget/ }));

    expect(screen.queryByText('Uncharged')).not.toBeInTheDocument();
  });
});
