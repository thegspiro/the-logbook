/**
 * Finance reports → Screening costs (owner decisions 2026-12-16 and
 * 2026-12-17): totals by month and by requirement, the chosen category's
 * budget beside them, and no member anywhere.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '@/test/utils';
import type { FiscalYear, ScreeningCostForecastReport } from '../types';

const mockListYears = vi.fn();
const mockScreeningCosts = vi.fn();
const mockScreeningCostsCsv = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  fiscalYearService: { list: (...args: unknown[]) => mockListYears(...args) as unknown },
  financeReportService: {
    screeningCosts: (...args: unknown[]) => mockScreeningCosts(...args) as unknown,
    screeningCostsCsv: (...args: unknown[]) => mockScreeningCostsCsv(...args) as unknown,
  },
}));

const mockSaveFile = vi.fn();
vi.mock('@/utils/fileDownload', () => ({
  saveFile: (...args: unknown[]) => mockSaveFile(...args) as unknown,
}));

import FinanceReportsPage from './FinanceReportsPage';

const year = {
  id: 'fy-27',
  name: 'FY2027',
  status: 'active',
  organizationId: 'org',
  startDate: '2027-01-01',
  endDate: '2027-12-31',
  isLocked: false,
} as FiscalYear;

const report: ScreeningCostForecastReport = {
  fiscalYearId: 'fy-27',
  fiscalYearName: 'FY2027',
  windowStart: '2027-01-01',
  windowEnd: '2027-12-31',
  budgetCategoryId: 'cat-med',
  budgetCategoryName: 'Medical',
  budgeted: '250.00',
  bookedTotal: '150.00',
  dueTotal: '150.00',
  total: '300.00',
  afterYearEndTotal: '425.50',
  unpricedVisits: 2,
  months: [
    {
      month: '2027-03',
      afterYearEnd: false,
      bookedCount: 1,
      bookedAmount: '150.00',
      dueCount: 1,
      dueAmount: '150.00',
      total: '300.00',
    },
    {
      month: '2028-01',
      afterYearEnd: true,
      bookedCount: 0,
      bookedAmount: '0.00',
      dueCount: 1,
      dueAmount: '425.50',
      total: '425.50',
    },
  ],
  requirements: [
    { requirementId: 'r-1', name: 'Annual physical', billingCadence: 'quarterly', visits: 2, amount: '300.00' },
  ],
};

const openReport = () => {
  window.history.pushState({}, '', '/finance/reports?report=screening-costs');
  return renderWithRouter(<FinanceReportsPage />);
};

beforeEach(() => {
  mockListYears.mockReset();
  mockListYears.mockResolvedValue([year]);
  mockScreeningCosts.mockReset();
  mockScreeningCosts.mockResolvedValue(report);
  mockScreeningCostsCsv.mockReset();
  mockScreeningCostsCsv.mockResolvedValue({ blob: new Blob(['x']), filename: 'screening-costs.csv' });
  mockSaveFile.mockReset();
});

afterEach(() => {
  window.history.pushState({}, '', '/');
});

describe('Screening costs report', () => {
  it('shows the expected total beside the budget, and warns when it is over', async () => {
    openReport();

    const [expected] = await screen.findAllByRole('definition');
    expect(expected).toHaveTextContent('$300.00');
    expect(mockScreeningCosts).toHaveBeenCalledWith('fy-27');
    expect(screen.getByText(/\$250\.00 in Medical/)).toBeInTheDocument();
    expect(screen.getByText('Expected costs exceed the budget')).toBeInTheDocument();
  });

  it('lists each billing month, marking one after the year ends', async () => {
    openReport();

    const table = await screen.findByRole('region', { name: 'Screening costs by month' });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('March 2027');
    expect(rows[1]).toHaveTextContent('1 visit');
    expect(rows[2]).toHaveTextContent('January 2028');
    expect(rows[2]).toHaveTextContent("After the year ends, not in this year's total");
    expect(rows[3]).toHaveTextContent('Total for the year');
  });

  it('says what is billed after the year ends is left to next year', async () => {
    openReport();

    expect(
      await screen.findByText(/\$425\.50 is billed after the year ends\. It is listed below but not counted here/)
    ).toBeInTheDocument();
  });

  it('says nothing about next year when every bill falls within this one', async () => {
    mockScreeningCosts.mockResolvedValue({ ...report, afterYearEndTotal: '0.00' });
    openReport();

    await screen.findByText('Expected');
    expect(screen.queryByText(/billed after the year ends/)).not.toBeInTheDocument();
  });

  it('totals each requirement with its billing', async () => {
    openReport();

    const table = await screen.findByRole('region', { name: 'Screening costs by requirement' });
    expect(within(table).getByText('Annual physical')).toBeInTheDocument();
    expect(within(table).getByText('Quarterly')).toBeInTheDocument();
  });

  it('counts a visit already held but not yet billed as booked', async () => {
    openReport();

    expect(
      await screen.findByText(/Booked is screenings already scheduled, or held and not yet billed;/)
    ).toBeInTheDocument();
  });

  it('says how many expected visits have no price', async () => {
    openReport();

    expect(await screen.findByText(/2 visits expected with no price/)).toBeInTheDocument();
  });

  it('asks for a budget category when none is chosen', async () => {
    mockScreeningCosts.mockResolvedValue({
      ...report,
      budgetCategoryId: null,
      budgetCategoryName: null,
      budgeted: null,
    });
    openReport();

    expect(await screen.findByText('No budget category chosen in Finance settings')).toBeInTheDocument();
  });

  it('says when nothing is expected', async () => {
    mockScreeningCosts.mockResolvedValue({ ...report, months: [], requirements: [], unpricedVisits: 0 });
    openReport();

    expect(await screen.findByText('No screening costs expected')).toBeInTheDocument();
  });

  it('downloads the CSV for the year on screen', async () => {
    const user = userEvent.setup();
    openReport();

    await screen.findByText('Expected');
    await user.click(screen.getByRole('button', { name: /Download/ }));

    expect(mockScreeningCostsCsv).toHaveBeenCalledWith('fy-27');
  });
});
