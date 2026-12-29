/**
 * What the grants screens say, against what the record holds: figures that
 * rounded away what was missing, dates marked late after the work was done,
 * and details that were stored but never shown.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { renderWithRouter } from '../../../test/utils';

const canManage = { current: true };
vi.mock('../../../stores/authStore', () => {
  const state = { checkPermission: (_permission: string) => canManage.current };
  return { useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state) };
});
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

const api = vi.hoisted(() => ({
  listApplicationsPage: vi.fn(),
  listOpportunities: vi.fn(),
  getGrantReport: vi.fn(),
  getFundraisingReport: vi.fn(),
  listCampaigns: vi.fn(),
  listDonors: vi.fn(),
  listPublicNamesWaiting: vi.fn(),
}));
vi.mock('../services/api', () => ({ grantsService: api, fundraisingService: api }));

const store = vi.hoisted(() => ({ current: {} }));
vi.mock('../store/grantsStore', () => ({ useGrantsStore: () => store.current }));

import CampaignsPage from './CampaignsPage';
import GrantApplicationsPage from './GrantApplicationsPage';
import GrantDetailPage from './GrantDetailPage';
import GrantOpportunitiesPage from './GrantOpportunitiesPage';
import GrantsDashboardPage from './GrantsDashboardPage';
import GrantsReportsPage from './GrantsReportsPage';

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  canManage.current = true;
  api.listPublicNamesWaiting.mockResolvedValue([]);
  api.listCampaigns.mockResolvedValue([]);
  api.listDonors.mockResolvedValue([]);
  api.listApplicationsPage.mockResolvedValue({ items: [], total: 0 });
  store.current = {};
});

describe('campaign progress', () => {
  const campaign = {
    id: 'c1',
    name: 'Engine Fund',
    campaignType: 'equipment',
    status: 'active',
    startDate: '2026-09-01',
    goalAmount: '1000.00',
    currentAmount: '996.50',
  };

  it('does not read 100% until the goal is met', async () => {
    api.listCampaigns.mockResolvedValue([campaign]);
    renderWithRouter(<CampaignsPage />);

    expect(await screen.findByText('$996.50')).toBeInTheDocument();
    expect(screen.getByText('of $1,000 (99%)')).toBeInTheDocument();
  });
});

describe('grant applications', () => {
  const application = (applicationStatus: string) => ({
    id: 'app-1',
    grantProgramName: 'AFG',
    grantAgency: 'FEMA',
    applicationStatus,
    applicationDeadline: '2020-01-15',
    priority: 'medium',
  });
  const show = (status: string) =>
    api.listApplicationsPage.mockImplementation((q: { status?: string }) =>
      Promise.resolve(
        !q.status || q.status === status ? { items: [application(status)], total: 1 } : { items: [], total: 0 }
      )
    );

  it.each([
    ['preparing', true],
    ['submitted', false],
    ['closed', false],
  ])('a passed deadline on a %s application is flagged: %s', async (status, flagged) => {
    show(status);
    renderWithRouter(<GrantApplicationsPage />);

    const deadline = await screen.findByText(/^Deadline:/);
    expect(deadline.className.includes('text-red-800')).toBe(flagged);
  });

  it('opens a table row from the keyboard through its name', async () => {
    show('submitted');
    renderWithRouter(<GrantApplicationsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Table' }));

    expect(await screen.findByRole('link', { name: 'AFG' })).toHaveAttribute('href', '/grants/applications/app-1');
  });

  it('keeps the loaded cards when the next batch fails, and offers it again', async () => {
    api.listApplicationsPage.mockImplementation((q: { status?: string; skip?: number }) => {
      if (q.status !== 'submitted') return Promise.resolve({ items: [], total: 0 });
      if (q.skip) return Promise.reject(new Error('offline'));
      return Promise.resolve({ items: [application('submitted')], total: 2 });
    });
    renderWithRouter(<GrantApplicationsPage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Show more (1 more)' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('AFG')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show more (1 more)' })).toBeInTheDocument();
  });

  it('does not tell a viewer to add an application', async () => {
    canManage.current = false;
    renderWithRouter(<GrantApplicationsPage />);

    expect(await screen.findByText('No grant applications found')).toBeInTheDocument();
    expect(screen.queryByText(/Add an application/)).not.toBeInTheDocument();
  });
});

describe('grant opportunities', () => {
  it('shows every stored detail, and says when the deadline has passed', async () => {
    api.listOpportunities.mockResolvedValue([
      {
        id: 'opp-1',
        name: 'AFG',
        agency: 'FEMA',
        category: 'equipment',
        deadlineType: 'fixed',
        deadlineDate: '2020-01-15',
        matchRequired: false,
        isActive: true,
        programUrl: 'https://example.gov/afg',
        federalProgramCode: '97.044',
        notes: 'Ask the regional office first.',
      },
    ]);
    renderWithRouter(<GrantOpportunitiesPage />);

    expect(await screen.findByText('Expired')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByRole('link', { name: 'Program Information' })).toHaveAttribute(
      'href',
      'https://example.gov/afg'
    );
    expect(screen.getByText('97.044')).toBeInTheDocument();
    expect(screen.getByText('Ask the regional office first.')).toBeInTheDocument();
  });
});

describe('grant detail', () => {
  const task = (status: string) => ({
    id: `task-${status}`,
    applicationId: 'app-1',
    taskType: 'progress_update',
    title: `A ${status} report`,
    description: null,
    dueDate: '2020-04-01',
    completedDate: null,
    status,
    priority: 'medium',
    assignedTo: null,
    reportTemplate: 'SF-425',
  });
  const line = (id: string, budgeted: string, spent: string) => ({
    id,
    category: 'equipment',
    description: id,
    amountBudgeted: budgeted,
    amountSpent: spent,
    amountCommitted: '0',
  });
  const renderDetail = () =>
    renderWithRouter(
      <Routes>
        <Route path="/grants/applications/:id" element={<GrantDetailPage />} />
      </Routes>
    );

  beforeEach(() => {
    window.history.pushState({}, '', '/grants/applications/app-1');
    store.current = {
      currentApplication: {
        id: 'app-1',
        grantProgramName: 'AFG',
        grantAgency: 'FEMA',
        applicationStatus: 'active',
        amountRequested: '1000.50',
        amountAwarded: '900.25',
        matchAmount: null,
        priority: 'medium',
        budgetItems: [line('Masks', '100', '150'), line('Radios', '0', '40'), line('Hose', '1000', '996')],
        expenditures: [
          {
            id: 'e1',
            description: 'Mileage',
            amount: '12',
            expenditureDate: '2026-01-05',
            budgetItemId: null,
            source: 'manual',
          },
        ],
        complianceTasks: [task('completed'), task('waived'), task('pending')],
        grantNotes: [],
      },
      isLoading: false,
      error: null,
      fetchApplication: () => Promise.resolve(),
    };
  });

  it('shows the amounts to the cent', () => {
    renderDetail();
    expect(screen.getByText('$1,000.50')).toBeInTheDocument();
    expect(screen.getByText('$900.25')).toBeInTheDocument();
  });

  it('shows how far over a line is, and one with no budget as over', async () => {
    renderDetail();
    await userEvent.click(screen.getByRole('button', { name: /^Budget/ }));

    const progress = (name: string) =>
      within(screen.getByRole('row', { name: new RegExp(name) })).getByTestId('budget-progress');
    expect(progress('Masks')).toHaveTextContent('150%');
    expect(progress('Radios')).toHaveTextContent('Over');
    expect(progress('Hose')).toHaveTextContent('99%');
  });

  it('flags a passed due date only while the task is open, and names its template', async () => {
    renderDetail();
    await userEvent.click(screen.getByRole('button', { name: /Compliance & Follow-Up/ }));

    const due = screen.getAllByText(/^Due:/).map((el) => el.className.includes('text-red-800'));
    expect(due).toEqual([false, false, true]);
    expect(screen.getAllByText('Report template: SF-425')).toHaveLength(3);
    expect(screen.getByRole('combobox', { name: 'Status of A pending report' })).toBeInTheDocument();
  });

  it('does not say a budget line changes when none was charged', async () => {
    renderDetail();
    await userEvent.click(screen.getByRole('button', { name: /^Expenditures/ }));
    await userEvent.click(screen.getByRole('button', { name: /Delete.*Mileage/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete this expenditure?' });
    expect(dialog).toHaveTextContent('It is not charged to a budget line.');
  });
});

describe('grants dashboard', () => {
  it('shows a gift to the cent and names its campaign', async () => {
    api.listCampaigns.mockResolvedValue([{ id: 'c1', name: 'Engine Fund' }]);
    store.current = {
      dashboard: {
        recentDonations: [
          {
            id: 'd1',
            donorName: 'Ann Lee',
            isAnonymous: false,
            amount: '25.50',
            donationDate: '2026-11-01T00:00:00Z',
            campaignId: 'c1',
            paymentMethod: 'check',
          },
        ],
        upcomingDeadlines: [],
        complianceTasksDue: [],
        pipelineSummary: [],
      },
      isLoading: false,
      error: null,
      fetchDashboard: () => Promise.resolve(),
      clearError: vi.fn(),
    };
    renderWithRouter(<GrantsDashboardPage />);

    expect(await screen.findByRole('link', { name: 'Engine Fund' })).toBeInTheDocument();
    expect(screen.getByText('$25.50')).toBeInTheDocument();
  });
});

describe('grants reports', () => {
  beforeEach(() => {
    api.getGrantReport.mockResolvedValue({
      totalApplications: 0,
      totalRequested: 0,
      totalAwarded: 0,
      totalSpent: 0,
      successRate: 0,
      awardedCount: 0,
      deniedCount: 0,
      complianceSummary: { totalTasks: 6, completed: 1, overdue: 0, pending: 0, waived: 5 },
      spendingByCategory: {},
    });
    api.getFundraisingReport.mockResolvedValue({
      totalDonations: '30.30',
      donationCount: 2,
      uniqueDonors: 2,
      averageGift: '15.15',
      donationsByMethod: { cash: '10.10', check: '20.20' },
      monthlyTotals: [{ month: '2026-10', total: '30.30' }],
    });
  });

  it('counts the waived tasks, so the figures add up to the total', async () => {
    renderWithRouter(<GrantsReportsPage />);
    await screen.findByText('Waived');
    expect(screen.getByTestId('compliance-waived')).toHaveTextContent('5');
  });

  it('shows the average gift and the breakdowns to the cent', async () => {
    renderWithRouter(<GrantsReportsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Fundraising' }));

    expect(await screen.findByText('$15.15')).toBeInTheDocument();
    expect(screen.getByText('$10.10')).toBeInTheDocument();
    expect(screen.getByText('$30.30')).toBeInTheDocument();
  });

  it('asks for a range in order instead of reporting nothing for it', async () => {
    renderWithRouter(<GrantsReportsPage />);
    await waitFor(() => expect(api.getGrantReport).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2019-01-01' } });

    expect(await screen.findByText('The end date cannot be before the start date.')).toBeInTheDocument();
    expect(api.getGrantReport).toHaveBeenCalledTimes(1);
  });
});
