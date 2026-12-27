/**
 * The Finance Administration header around a finance page: drawn for a
 * finance officer, with the page's own header reduced to its actions; left
 * off for a member following their own requests, whose page keeps the header
 * it always had.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockCheckPermission = vi.fn();
const mockGetAdminHubSummary = vi.fn();

vi.mock('../../../services/adminHubService', () => ({
  adminHubService: {
    getSummary: (...args: unknown[]) => mockGetAdminHubSummary(...args) as unknown,
  },
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as boolean }),
}));

const mockFetchDashboard = vi.fn();
vi.mock('../store/financeStore', () => ({
  useFinanceStore: (selector: (s: { fetchDashboard: () => Promise<void> }) => unknown) =>
    selector({ fetchDashboard: mockFetchDashboard }),
}));

import { FinanceAdminLayout } from './FinanceAdminLayout';
import { FinancePageHeader } from './FinancePageHeader';

const Page = () => (
  <>
    <FinancePageHeader
      title="Dues"
      description="What members owe and have paid"
      actions={
        <button type="button" className="btn-primary">
          Add Schedule
        </button>
      }
    />
    <p>dues body</p>
  </>
);

const renderAt = (url: string) => {
  window.history.pushState({}, '', url);
  return renderWithRouter(
    <FinanceAdminLayout>
      <Page />
    </FinanceAdminLayout>
  );
};

const grant = (...held: string[]) => mockCheckPermission.mockImplementation((p: string) => held.includes(p));

describe('FinanceAdminLayout', () => {
  beforeEach(() => {
    mockCheckPermission.mockReset();
    mockFetchDashboard.mockReset();
    mockFetchDashboard.mockResolvedValue(undefined);
    mockGetAdminHubSummary.mockReset();
    mockGetAdminHubSummary.mockResolvedValue({
      moduleKey: 'finance',
      generatedAt: '2026-12-22T12:00:00Z',
      timezone: 'UTC',
      metrics: [],
      attention: [],
    });
  });

  it('draws the hub header for the treasurer and keeps only the page actions', async () => {
    grant('finance.view', 'finance.manage', 'finance.approve', 'finance.configure_approvals');
    renderAt('/finance/dues');

    expect(await screen.findByRole('heading', { level: 1, name: 'Finance Administration' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Dues' })).not.toBeInTheDocument();
    expect(screen.queryByText('What members owe and have paid')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Schedule' })).toBeInTheDocument();
    expect(screen.getByText('dues body')).toBeInTheDocument();

    // Dues is its area's one page, so the area tab is the whole of it.
    expect(screen.getByRole('tab', { name: 'Dues' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('navigation', { name: 'Dues pages' })).not.toBeInTheDocument();
    expect(screen.getByTestId('admin-hub-hint')).toHaveTextContent(/^Dues: /);
    expect(mockGetAdminHubSummary).toHaveBeenCalledWith('finance');
  });

  it('asks for the metrics only with finance.manage, which the summary requires', async () => {
    grant('finance.view');
    renderAt('/finance/dues');

    expect(await screen.findByRole('heading', { level: 1, name: 'Finance Administration' })).toBeInTheDocument();
    expect(mockGetAdminHubSummary).not.toHaveBeenCalled();
  });

  it('reloads the figures when the officer moves to another page', async () => {
    grant('finance.view', 'finance.manage');
    const user = userEvent.setup();
    renderAt('/finance/dues');
    await screen.findByRole('heading', { level: 1, name: 'Finance Administration' });
    expect(mockGetAdminHubSummary).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('tab', { name: /Budgets/ }));

    await waitFor(() => expect(mockGetAdminHubSummary).toHaveBeenCalledTimes(2));
  });

  it('keeps the hub off a printed board report', async () => {
    grant('finance.view', 'finance.manage');
    renderAt('/finance/reports');

    expect(await screen.findByRole('heading', { level: 1, name: 'Finance Administration' })).toBeInTheDocument();
    expect(screen.getByTestId('admin-hub-chrome')).toHaveClass('print:hidden');
    expect(screen.getByTestId('admin-hub-body')).not.toHaveClass('print:hidden');
  });

  it('prints the hub on other pages, as every hub does', async () => {
    grant('finance.view', 'finance.manage');
    renderAt('/finance/dues');

    expect(await screen.findByRole('heading', { level: 1, name: 'Finance Administration' })).toBeInTheDocument();
    expect(screen.getByTestId('admin-hub-chrome')).not.toHaveClass('print:hidden');
  });

  it('leaves a member following their own requests on the page they had', () => {
    grant('finance.request');
    renderAt('/finance/approvals');

    expect(screen.queryByRole('heading', { name: 'Finance Administration' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Dues' })).toBeInTheDocument();
    expect(screen.getByText('What members owe and have paid')).toBeInTheDocument();
    expect(mockGetAdminHubSummary).not.toHaveBeenCalled();
  });
});
