import type {
  AdvancesReport,
  AmendmentLogReport,
  BudgetCategory,
  BudgetVsActualReport,
  DuesDelinquencyReport,
  FunctionalExpensesReport,
  FundBalancesReport,
  PaymentsRegisterReport,
  PaymentsRegisterRow,
  PurchasesByVendorReport,
} from '../../frontend/src/modules/finance/types';
import { type Department, type Handlers, STATIONS, budgetSummary, usd } from './treasurer';

/**
 * The finance reports for the Treasurer guide's department, worked out from
 * the same rows its other screens show. Pass the result to `openFinance`
 * beside a scene's own handlers.
 *
 * Every vendor, member, amount and check number is invented.
 */

const row = (
  paidOn: string,
  kind: PaymentsRegisterRow['kind'],
  number: string,
  payee: string,
  description: string,
  amount: number,
  budgetLine: string | null,
  checkNumber: string | null = null
): PaymentsRegisterRow => ({
  paidOn,
  kind,
  entityId: `paid-${number}-${kind}`,
  number,
  payee,
  description,
  budgetLine,
  checkNumber,
  amount: usd(amount),
});

/** September and October 2026. The tent rental's first check was lost, voided and written again. */
export const PAYMENTS: PaymentsRegisterRow[] = [
  row(
    '2026-09-02',
    'check_request',
    'CR-2026-0061',
    'Oakville Electric',
    'August service',
    1184.22,
    'Utilities',
    '2201'
  ),
  row(
    '2026-09-04',
    'purchase_request',
    'PR-2026-0041',
    'Valley Fire Equipment',
    'Structural gloves',
    1140,
    'Turnout Gear'
  ),
  row('2026-09-09', 'expense_report', 'ER-2026-0018', 'Sam Keller', 'Cleaning supplies', 86.4, 'Station Supplies'),
  row(
    '2026-09-14',
    'check_request',
    'CR-2026-0063',
    'Lakeside Rentals',
    'Tent, open house',
    425,
    'Fundraising Costs',
    '2204'
  ),
  row(
    '2026-09-16',
    'check_void',
    'CR-2026-0063',
    'Lakeside Rentals',
    'Tent, open house',
    -425,
    'Fundraising Costs',
    '2204'
  ),
  row(
    '2026-09-17',
    'check_request',
    'CR-2026-0064',
    'Lakeside Rentals',
    'Tent, open house',
    425,
    'Fundraising Costs',
    '2206'
  ),
  row(
    '2026-09-24',
    'purchase_request',
    'PR-2026-0044',
    'Harbor Diesel',
    'Brake service, Engine 2',
    2310.5,
    'Apparatus Repairs'
  ),
  row('2026-09-30', 'expense_report', 'ER-2026-0021', 'Casey Nguyen', 'Fuel, Utility 1', 64.15, 'Fuel'),
  row(
    '2026-10-05',
    'check_request',
    'CR-2026-0068',
    'Oakville Electric',
    'September service',
    1126.9,
    'Utilities',
    '2211'
  ),
];

const total = (rows: { amount: string }[]) => usd(rows.reduce((t, r) => t + Number(r.amount), 0));

const lineLabel = (category: string, station?: string | null) => (station ? `${category} (${station})` : category);

const CLASSES = ['program', 'management_general', 'fundraising'] as const;

/**
 * `GET /finance/reports/*`, as `finance_report_service.py` answers them, on
 * the department's calendar day `today`. A report dated earlier leaves out the
 * payments made since, and its commitments, which are not kept by date.
 */
export const reports = (dept: Department, today: string, payments: PaymentsRegisterRow[] = PAYMENTS): Handlers => {
  const year = (id: string | null) => dept.years.find((y) => y.id === id) ?? dept.years[0];
  const between = (query: URLSearchParams) => ({
    start: query.get('start') ?? '',
    end: query.get('end') ?? '',
  });
  return {
    'GET reports/budget-vs-actual': ({ query }): BudgetVsActualReport => {
      const fy = year(query.get('fiscal_year_id'));
      const asOf = query.get('as_of') ?? today;
      const includesCommitted = asOf >= today;
      const lines = dept.budgets.filter((b) => b.fiscalYearId === fy?.id);
      const rows = lines.map((b) => {
        const station = STATIONS.find((s) => s.id === b.stationId)?.name ?? null;
        const label = lineLabel(b.categoryName ?? '', station);
        const since = payments
          .filter((p) => p.budgetLine === label && p.paidOn > asOf && p.paidOn <= today)
          .reduce((t, p) => t + Number(p.amount), 0);
        const spent = Number(b.amountSpent) - since;
        const committed = includesCommitted ? Number(b.amountEncumbered) : 0;
        const budget = Number(b.amountBudgeted);
        return {
          budgetId: b.id,
          categoryName: b.categoryName ?? '',
          stationName: station,
          originalBudget: b.originalAmount ?? b.amountBudgeted,
          amendments: b.amendmentsTotal ?? '0.00',
          budget: b.amountBudgeted,
          spent: usd(spent),
          committed: includesCommitted ? usd(committed) : null,
          remaining: usd(budget - spent - committed),
          percentUsed: budget > 0 ? ((spent + committed) / budget) * 100 : null,
          runningSpent: null,
          runningSpentDiffers: false,
        };
      });
      const sum = (key: 'originalBudget' | 'amendments' | 'budget' | 'spent' | 'committed' | 'remaining') =>
        usd(rows.reduce((t, r) => t + Number(r[key] ?? 0), 0));
      return {
        fiscalYearId: fy?.id ?? '',
        fiscalYearName: fy?.name ?? '',
        asOf,
        includesCommitted,
        rows,
        totals: {
          originalBudget: sum('originalBudget'),
          amendments: sum('amendments'),
          budget: sum('budget'),
          spent: sum('spent'),
          committed: includesCommitted ? sum('committed') : null,
          remaining: sum('remaining'),
        },
      };
    },
    'GET reports/amendment-log': ({ query }): AmendmentLogReport => {
      const fy = year(query.get('fiscal_year_id'));
      const rows = dept.amendments.map((a) => ({
        amendmentId: a.id,
        budgetId: a.budgetId,
        categoryName: dept.budgets.find((b) => b.id === a.budgetId)?.categoryName ?? '',
        amount: a.amount,
        isReversal: a.isReversal ?? false,
        reason: a.reason,
        approvedBy: a.approvedBy,
        approvedOn: a.approvedOn,
        enteredByName: a.enteredByName ?? null,
        enteredAt: a.createdAt,
        status: a.status ?? 'confirmed',
        decidedByName: a.decidedByName ?? null,
        decidedAt: a.decidedAt ?? null,
        decisionNote: a.decisionNote ?? null,
      }));
      return {
        fiscalYearId: fy?.id ?? '',
        fiscalYearName: fy?.name ?? '',
        rows,
        confirmedNet: total(rows.filter((r) => r.status === 'confirmed')),
      };
    },
    'GET reports/payments-register': ({ query }): PaymentsRegisterReport => {
      const { start, end } = between(query);
      const rows = payments.filter((p) => p.paidOn >= start && p.paidOn <= end);
      return { start, end, rows, total: total(rows) };
    },
    'GET reports/functional-expenses': ({ query }): FunctionalExpensesReport => {
      const { start, end } = between(query);
      // The register lists September on, so a range from the first of the year
      // is the year's spending less what was paid after it.
      const wholeYear = dept.years.some((y) => y.startDate.slice(0, 10) >= start && y.startDate.slice(0, 10) <= today);
      const paid = (name: string, from: string, to: string) =>
        payments
          .filter((p) => p.budgetLine?.startsWith(name) && p.paidOn >= from && p.paidOn <= to)
          .reduce((t, p) => t + Number(p.amount), 0);
      const spent = (c: BudgetCategory) =>
        wholeYear
          ? Number(budgetSummary(dept.budgets.filter((b) => b.categoryId === c.id)).totalSpent) -
            (paid(c.name, end, today) - paid(c.name, end, end))
          : paid(c.name, start, end);
      const classes = CLASSES.map((functionalClass) => {
        const categories = dept.categories
          .filter((c) => c.functionalClass === functionalClass)
          .map((c) => ({ categoryId: c.id, categoryName: c.name, amount: usd(spent(c)) }))
          .filter((c) => Number(c.amount) !== 0);
        return { functionalClass, categories, total: total(categories) };
      });
      return { start, end, classes, total: usd(classes.reduce((t, c) => t + Number(c.total), 0)) };
    },
    'GET reports/advances': (): AdvancesReport => {
      const open = dept.advances.filter((a) => Number(a.outstanding) > 0);
      const owed = (rows: typeof open) => usd(rows.reduce((t, a) => t + Number(a.outstanding), 0));
      return { advances: open, outstanding: owed(open), overdueOutstanding: owed(open.filter((a) => a.overdue)) };
    },
    'GET reports/dues-delinquency': ({ query }): DuesDelinquencyReport => {
      const rows = [
        ['m-1', 'Avery Collins', '2026-03-31', 85, 10, 197],
        ['m-2', 'Morgan Hayes', '2026-03-31', 85, 10, 197],
        ['m-3', 'Drew Santos', '2026-03-31', 45, 10, 197],
      ] as const;
      return {
        ...between(query),
        asOf: today,
        expected: '3450.00',
        collected: '3035.00',
        waived: '150.00',
        outstanding: '265.00',
        membersOverdue: rows.length,
        rows: rows.map(([memberId, memberName, oldestDue, owed, lateFees, daysOverdue]) => ({
          memberId,
          memberName,
          overdueRecords: 1,
          amountOverdue: usd(owed),
          lateFees: usd(lateFees),
          oldestDue,
          daysOverdue,
        })),
        totalOverdue: usd(rows.reduce((t, r) => t + r[3], 0)),
      };
    },
    'GET reports/purchases-by-vendor': ({ query }): PurchasesByVendorReport => {
      const fy = year(query.get('fiscal_year_id'));
      const rows = [
        ['Valley Fire Equipment', 14, 8400, 38215],
        ['Harbor Diesel', 9, 0, 28104.5],
        ['Oakville Building Supply', 11, 640, 4120.75],
        ['Tri-County Uniform', 3, 0, 3135],
      ] as const;
      const of = (i: 2 | 3) => rows.reduce((t, r) => t + r[i], 0);
      return {
        fiscalYearId: fy?.id ?? '',
        fiscalYearName: fy?.name ?? '',
        rows: rows.map(([vendor, orders, open, paid]) => ({
          vendor,
          orders,
          open: usd(open),
          paid: usd(paid),
          total: usd(open + paid),
        })),
        totalOpen: usd(of(2)),
        totalPaid: usd(of(3)),
        total: usd(of(2) + of(3)),
      };
    },
    'GET reports/fund-balances': (): FundBalancesReport => {
      const funds = [
        ['fund-memorial', 'Memorial Garden Fund', 'The firefighters’ memorial', 14250, 5120, 1800],
        ['fund-water', 'Water Rescue Fund', 'Boat, dry suits and training', 8600, 6475, 0],
      ] as const;
      const of = (i: 3 | 4 | 5) => funds.reduce((t, f) => t + f[i], 0);
      return {
        funds: funds.map(([campaignId, name, purpose, received, spent, committed]) => ({
          campaignId,
          name,
          purpose,
          active: true,
          received: usd(received),
          spent: usd(spent),
          committed: usd(committed),
          awaitingApproval: '0.00',
          available: usd(received - spent - committed),
        })),
        received: usd(of(3)),
        spent: usd(of(4)),
        committed: usd(of(5)),
        awaitingApproval: '0.00',
        available: usd(of(3) - of(4) - of(5)),
      };
    },
  };
};
