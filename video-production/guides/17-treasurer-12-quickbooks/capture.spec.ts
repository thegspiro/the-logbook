import { expect, test } from '@playwright/test';

import type {
  AdvanceExportReadiness,
  DuesExportReadiness,
  ExportLog,
  ExportMapping,
  ExportReadiness,
  ExportReadinessCategory,
  QuickBooksChart,
} from '../../../frontend/src/modules/finance/types';
import { SCALE, centre, recordShots, tap } from '../../lib/recorder';
import { TREASURER, VIEW, category, nameOf, oakville, open, openFinance, ring, type, goTo } from '../../lib/treasurer';

/**
 * Treasurer guide, Episode 12 — "Send It All to QuickBooks", on a landscape tablet.
 *
 * The QuickBooks Export page: a chart of accounts uploaded, the last category
 * mapped, the dues and cash advance accounts filled in, and September exported
 * and marked imported. An export with any payment whose category lacks an
 * account is refused whole, and each payment is sent once. QuickBooks' own
 * screens are not filmed. The accounts are invented.
 */

const NOW = '2026-10-06T15:00:00Z';
const CHECKING = 'Operating Checking';

const dept = oakville();
dept.categories = [
  ...dept.categories,
  category('cat-fuel-station-2', 'Generator Fuel', { parentCategoryId: 'cat-fuel', path: ['Fuel', 'Generator Fuel'] }),
];

/** Every category's account but Training's, which is mapped on camera. */
const ACCOUNTS: Record<string, string> = {
  'Apparatus Repairs': 'Repairs:Apparatus',
  Fuel: 'Vehicle Fuel',
  'Fundraising Costs': 'Fundraising Expense',
  Insurance: 'Insurance Expense',
  'Station Supplies': 'Supplies',
  'Turnout Gear': 'Protective Equipment',
  Utilities: 'Utilities',
};

const mapping = (internalCategory: string, qbAccountName: string, qbOffsetAccountName: string): ExportMapping => ({
  id: `map-${internalCategory.toLowerCase().replaceAll(' ', '-')}`,
  organizationId: 'org-oakville',
  internalCategory,
  qbAccountName,
  qbOffsetAccountName,
  mappingType: 'expense',
  createdAt: NOW,
  updatedAt: NOW,
});
const mappings = Object.entries(ACCOUNTS).map(([name, account]) => mapping(name, account, CHECKING));

let dues: DuesExportReadiness = {
  enabled: false,
  schedules: [{ scheduleId: 'schedule-2026', name: '2026 Annual Dues', isActive: true, status: 'no_income' }],
};
let advances: AdvanceExportReadiness = { status: 'no_advances_account' };
let chart: QuickBooksChart = { uploadedAt: null, accounts: [] };
let logs: ExportLog[] = [];

const readiness = (): ExportReadiness => ({
  categories: dept.categories.map((c): ExportReadinessCategory => {
    const own = mappings.find((m) => m.internalCategory === c.name);
    const parent = c.parentCategoryId ? dept.categories.find((p) => p.id === c.parentCategoryId) : undefined;
    const used = own ?? mappings.find((m) => m.internalCategory === parent?.name);
    return {
      categoryId: c.id,
      categoryName: c.name,
      isActive: true,
      status: used ? 'ready' : 'no_account',
      accountName: used?.qbAccountName ?? null,
      accountSource: own ? 'mapping' : used ? 'parent' : null,
      offsetAccountName: used?.qbOffsetAccountName ?? null,
      accountInheritedFrom: own ? null : (parent?.name ?? null),
      offsetInheritedFrom: own ? null : (parent?.name ?? null),
      mappingIds: own ? [own.id] : [],
    };
  }),
  unmatchedMappingIds: [],
  dues,
  advances,
  chartUploaded: Boolean(chart.uploadedAt),
});

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-12-quickbooks', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, NOW, {
    'GET export/readiness': readiness,
    'GET export/mappings': () => mappings,
    'GET export/logs': () => logs,
    'GET export/chart-of-accounts': () => chart,
    'POST export/chart-of-accounts': () => {
      chart = {
        uploadedAt: NOW,
        uploadedByName: nameOf(TREASURER),
        accounts: [...Object.values(ACCOUNTS), 'Training Expense', CHECKING, 'Dues Income', 'Member Advances'].map(
          (name) => ({ name })
        ),
      };
      return chart;
    },
    'POST export/mappings': ({ body }) => {
      const made = mapping(String(body.internalCategory), String(body.qbAccountName), String(body.qbOffsetAccountName));
      mappings.push(made);
      return made;
    },
    'PUT export/dues-accounts': ({ body }) => {
      const income = text(body.incomeAccount);
      const deposit = text(body.depositAccount);
      dues = {
        enabled: true,
        defaultIncomeAccount: income,
        defaultDepositAccount: deposit,
        schedules: dues.schedules.map((s) => ({
          ...s,
          status: 'ready',
          incomeAccount: income,
          incomeSource: 'default',
          depositAccount: deposit,
          depositSource: 'default',
        })),
      };
      return dues;
    },
    'PUT export/advance-accounts': ({ body }) => {
      advances = {
        status: 'ready',
        advancesAccount: text(body.advancesAccount),
        cashAccount: text(body.cashAccount),
      };
      return advances;
    },
    'GET grant-accounts': () => [
      {
        grantId: 'grant-afg',
        grantTitle: 'Assistance to Firefighters Grant (AFG)',
        status: 'active',
        lines: [
          {
            id: 'line-scba',
            name: 'Air packs',
            category: 'equipment',
            qbAccountName: 'Protective Equipment',
            qbOffsetAccountName: CHECKING,
            functionalClass: 'program',
          },
        ],
      },
    ],
    'POST export/transactions': ({ body }) => {
      logs = [
        {
          id: 'log-september',
          organizationId: 'org-oakville',
          exportType: 'transactions',
          dateRangeStart: String(body.dateRangeStart),
          dateRangeEnd: String(body.dateRangeEnd),
          recordCount: 14,
          fileFormat: 'csv',
          exportedBy: TREASURER.id,
          exportedByName: nameOf(TREASURER),
          exportedAt: NOW,
          status: 'successful',
          completedAt: NOW,
        },
      ];
      return {};
    },
    'POST export/logs/:id/imported': ({ params }) => {
      logs = logs.map((l) =>
        l.id === params.id ? { ...l, importedAt: NOW, importedBy: TREASURER.id, importedByName: nameOf(TREASURER) } : l
      );
      return logs.find((l) => l.id === params.id);
    },
  });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const section = (heading: string) =>
    main.locator('section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
  const addTraining = button('Add a mapping for Training');
  await open(page, '/finance', main.getByRole('heading', { name: 'Budget Health' }), 'header');

  await recordShots(page, '17-treasurer-12-quickbooks', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
    });

    await shot('chart', async () => {
      await goTo(page, 'Settings', 'QuickBooks Export');
      const upload = section('QuickBooks chart of accounts');
      await centre(page, upload);
      await ring(page, upload.locator('label', { hasText: 'Upload chart of accounts' }), 3000);
      await upload.locator('input[type="file"]').setInputFiles({
        name: 'account-list.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Account,Type\nOperating Checking,Bank\n'),
      });
      await expect(upload.getByText(/accounts, uploaded/)).toBeVisible();
      await ring(page, upload.getByText(/accounts, uploaded/), 2000);
    });

    await shot('categories', async () => {
      await centre(page, addTraining);
      await tap(page, addTraining);
      await type(page, dialog.locator('#mapping-account'), 'Training Expense', 60);
      await type(page, dialog.locator('#mapping-offset'), CHECKING, 60);
      await tap(page, dialog.getByRole('button', { name: 'Add mapping' }));
      await expect(dialog).toBeHidden();
    });

    await shot('ready', async () => {
      const rows = section('Budget categories').getByRole('row');
      const training = rows.filter({ hasText: 'Training Expense' });
      await centre(page, training);
      await ring(page, training.getByText('Ready'), 1800);
      const generator = rows.filter({ hasText: 'Generator Fuel' });
      await centre(page, generator);
      await ring(page, generator, 2600);
    });

    await shot('dues', async () => {
      const form = section('Dues');
      await centre(page, form.locator('#dues-default-income'));
      await type(page, form.locator('#dues-default-income'), 'Dues Income', 50);
      await type(page, form.locator('#dues-default-deposit'), CHECKING, 40);
      await tap(page, form.getByRole('button', { name: 'Save' }));
      await expect(form.getByText('Ready')).toBeVisible();
    });

    await shot('advances', async () => {
      const form = section('Cash advances');
      await centre(page, form.locator('#advances-account'));
      await type(page, form.locator('#advances-account'), 'Member Advances', 45);
      await type(page, form.locator('#advances-cash-account'), CHECKING, 40);
      await tap(page, form.getByRole('button', { name: 'Save' }));
      await expect(form.getByText('Ready')).toBeVisible();
      await centre(page, section('Grant accounts').getByRole('row').filter({ hasText: 'Air packs' }));
    });

    await shot('run', async () => {
      const run = section('Run an export');
      await centre(page, run);
      await ring(page, run.locator('#export-start'), 1200);
      await ring(page, run.locator('#export-end'), 1200);
      await tap(page, run.getByRole('button', { name: 'Download QuickBooks file' }));
      await expect(page.getByText('QuickBooks file downloaded')).toBeVisible();
    });

    await shot('once', async () => {
      const sent = main.getByText('Include payments already sent to QuickBooks');
      await centre(page, sent);
      await page.waitForTimeout(1200);
      await centre(page, section('Export history'));
    });

    await shot('import', async () => {
      const mark = main.getByRole('button', { name: /^Mark the export for .* as imported into QuickBooks$/ });
      await centre(page, mark);
      await page.waitForTimeout(3200);
      await tap(page, mark);
      await expect(section('Export history').getByText('Imported', { exact: true })).toBeVisible();
    });
  });
});
