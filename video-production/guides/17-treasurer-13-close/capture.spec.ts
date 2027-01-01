import { expect, test } from '@playwright/test';

import type { CheckRequest, FiscalYearOpenItem } from '../../../frontend/src/modules/finance/types';
import { SCALE, centre, recordShots, tap } from '../../lib/recorder';
import { FY26, SAM, TAYLOR, VIEW, check, nameOf, oakville, open, openFinance, ring, type } from '../../lib/treasurer';
import { PAYMENTS, reports } from '../../lib/treasurer-reports';

/**
 * Treasurer guide, Episode 13 — "Close the Year", on a landscape tablet.
 *
 * FY 2026 is marked closing in December, its last open check is issued in
 * January, and it is locked. A check still open and an approved reimbursement
 * request both stop the lock, and a cash advance still out does not
 * (`FinanceService.fiscal_year_open_items`), so the dialog lists all three. Every amount and name is invented.
 */

const CR = '4e018293-d5f6-41a7-82a3-b4c5d6e7f809';
const OIL = 'Oakville Heating Oil';

const dept = oakville();
const oil: CheckRequest = check(CR, 'CR-2026-0091', OIL, 'December heating oil', 742.18, {
  createdAt: '2026-12-22T15:00:00Z',
  approvedAt: '2026-12-29T15:00:00Z',
  canIssue: true,
  receiptDocumentId: 'doc-oil',
  receiptFileUrl: `/api/v1/finance/check-requests/${CR}/receipt`,
});
dept.checks = [oil];
const year = dept.years[0];
if (!year) throw new Error('FY 2026 is missing');

/** Paid in full off camera, once the film has shown it holding up the lock. */
const emt = {
  id: 'rr-emt',
  organizationId: 'org-oakville',
  requestNumber: 'RR-2026-0011',
  requestTypeId: 'type-emt',
  requestTypeName: 'EMT class',
  fiscalYearId: FY26,
  requestedBy: TAYLOR.id,
  requesterName: nameOf(TAYLOR),
  title: 'EMT refresher, fall term',
  vendorIsPreferred: false,
  totalAmount: '310.00',
  status: 'approved' as 'approved' | 'paid',
  gateWarnings: [],
  submittedAt: '2026-11-02T15:00:00Z',
  approvedAt: '2026-11-04T15:00:00Z',
  createdAt: '2026-11-02T15:00:00Z',
  updatedAt: '2026-11-04T15:00:00Z',
};

const openItems = (): FiscalYearOpenItem[] => [
  ...(oil.status === 'approved'
    ? [
        {
          kind: 'check_request' as const,
          entityId: CR,
          number: oil.requestNumber,
          description: `${OIL}: December heating oil`,
          status: 'approved',
          amount: oil.amount,
          blocksLock: true,
        },
      ]
    : []),
  ...(emt.status === 'approved'
    ? [
        {
          kind: 'reimbursement_request' as const,
          entityId: emt.id,
          number: emt.requestNumber,
          description: emt.title,
          status: 'approved',
          amount: emt.totalAmount,
          blocksLock: true,
        },
      ]
    : []),
  {
    kind: 'cash_advance' as const,
    entityId: 'advance-water',
    number: 'CR-2026-0078',
    description: `${nameOf(SAM)}: Water rescue course travel`,
    status: 'issued',
    amount: '184.75',
    blocksLock: false,
  },
];

const JANUARY = '2027-01-12T16:00:00Z';
let clock = '2026-12-28T16:00:00Z';

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-13-close', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, clock, {
    ...reports(dept, '2027-01-12', [
      ...PAYMENTS,
      {
        paidOn: '2026-12-29',
        kind: 'check_request',
        entityId: 'paid-december',
        number: 'CR-2026-0090',
        payee: 'Oakville Electric',
        description: 'December service',
        budgetLine: 'Utilities',
        checkNumber: '2243',
        amount: '1204.66',
      },
    ]),
    'POST fiscal-years/:id/begin-close': () => Object.assign(year, { status: 'closed', closingStartedAt: clock }),
    'GET fiscal-years/:id/open-items': openItems,
    'POST fiscal-years/:id/lock': ({ body }) =>
      Object.assign(year, { isLocked: true, lockedAt: clock, closingNotes: String(body.notes) }),
    'POST check-requests/:id/issue': ({ query }) =>
      Object.assign(oil, {
        status: 'issued',
        canIssue: false,
        checkNumber: query.get('check_number') ?? '',
        checkDate: clock,
      }),
    'GET reimbursement-requests': () => [emt],
  });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const begin = button('Begin year-end close');
  await open(page, '/finance/settings', begin);
  await centre(page, begin);

  await recordShots(page, '17-treasurer-13-close', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
    });

    await shot('begin', async () => {
      await tap(page, begin);
      await page.waitForTimeout(1600);
      await tap(page, dialog.getByRole('button', { name: 'Begin close' }));
      await expect(button('Lock')).toBeVisible();
    });

    await shot(
      'late',
      async () => {
        await ring(page, main.getByText(/Late requests are still taken/), 3600);
      },
      async () => {
        clock = JANUARY;
        await page.clock.setFixedTime(new Date(JANUARY));
        await open(page, '/finance/settings', button('Lock'));
        await centre(page, button('Lock'));
      }
    );

    await shot(
      'lock',
      async () => {
        await tap(page, button('Lock'));
        const item = dialog.getByRole('listitem').filter({ hasText: OIL });
        await expect(item).toBeVisible();
        await ring(page, item, 2600);
        await tap(page, dialog.getByRole('link', { name: oil.requestNumber }));
        await tap(page, button('Issue Check'));
        await type(page, dialog.getByLabel('Check number'), '2246', 120);
        await tap(page, dialog.getByRole('button', { name: 'Issue check' }));
        await expect(button('Void Request')).toBeVisible();
      },
      async () => {
        await open(page, '/finance/reimbursement-requests', main.getByText('EMT refresher, fall term').first());
      }
    );

    await shot(
      'reimb',
      async () => {
        await page.waitForTimeout(3600);
        await ring(page, main.getByText('EMT refresher, fall term').first(), 3000);
      },
      async () => {
        emt.status = 'paid';
        await open(page, '/finance/settings', button('Lock'));
        await centre(page, button('Lock'));
      }
    );

    await shot(
      'advances',
      async () => {
        await tap(page, button('Lock'));
        await ring(page, dialog.getByRole('listitem').filter({ hasText: nameOf(SAM) }), 2800);
      },
      async () => {
        await open(page, '/finance/reports?report=payments-register', main.locator('#register-start'));
        // Off camera, because whichever date goes first the pair is briefly
        // invalid and the report says so in red.
        await main.locator('#register-start').fill('2026-01-01');
        await main.locator('#register-end').fill('2026-12-31');
        await expect(main.getByText('CR-2026-0090')).toBeVisible();
        // The recorder's picture runs a few frames behind the page, so without
        // this the red message is on screen for an instant at the cut.
        await page.waitForTimeout(500);
      }
    );

    await shot(
      'register',
      async () => {
        await ring(page, main.locator('#register-start'), 1000);
        await ring(page, main.locator('#register-end'), 1000);
        await centre(page, main.getByText('CR-2026-0090'));
      },
      async () => {
        await open(page, '/finance/settings', button('Lock'));
        await centre(page, button('Lock'));
        await button('Lock').click();
        await expect(dialog.getByText(/Nothing is open/)).toBeVisible();
      }
    );

    await shot('notes', async () => {
      await type(
        page,
        dialog.locator('#fiscal-year-lock-notes'),
        'Reconciled to the December 31 bank statement. Final QuickBooks export imported 1/11.',
        28
      );
      await tap(page, dialog.getByRole('button', { name: 'Lock the year' }));
      await expect(dialog).toBeHidden();
    });

    await shot('permanent', async () => {
      const badge = main.getByText('Closed', { exact: true }).first();
      await centre(page, badge);
      await page.waitForTimeout(3000);
      await ring(page, badge, 2600);
    });
  });
});
