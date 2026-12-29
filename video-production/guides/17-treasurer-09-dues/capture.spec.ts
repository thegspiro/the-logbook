import { expect, test } from '@playwright/test';

import type { DuesSchedule, DuesSummary, MemberDues } from '../../../frontend/src/modules/finance/types';
import type { ZeffyDuesMatch, ZeffyPayment } from '../../../frontend/src/modules/grants-fundraising/types';
import { SCALE, centre, choose, recordShots, settle, tap } from '../../lib/recorder';
import {
  FY26,
  Refusal,
  TREASURER,
  VIEW,
  nameOf,
  oakville,
  open,
  openFinance,
  pickDate,
  ring,
  serve,
  type,
  usd,
  goTo,
} from '../../lib/treasurer';

/**
 * Treasurer guide, Episode 9 — "Collect Dues Without the Spreadsheet", on a landscape tablet.
 *
 * The Treasurer creates the 2026 schedule, bills everyone from it, takes an
 * $85 member's $100 check, waives one member's dues and puts them back, then
 * credits a payment made through Zeffy. Nobody records or waives their own
 * dues, and the member a Zeffy payment suggests is only the one whose email
 * the payer typed, so the film picks between two members of nearly the same
 * name. The members and amounts are invented.
 */

const NOW = '2026-01-06T16:00:00Z';
const DUES = 85;

const dept = oakville();
const schedules: DuesSchedule[] = [];

const MEMBERS = [
  ['m-collins', 'Avery Collins'],
  ['m-hayes', 'Morgan Hayes'],
  ['m-santos', 'Drew Santos'],
  ['m-sullivan-m', 'Michael Sullivan'],
  ['m-sullivan', 'Mike Sullivan'],
  [TREASURER.id, nameOf(TREASURER)],
] as const;

const bill = (scheduleId: string): MemberDues[] =>
  MEMBERS.map(([userId, memberName]) => ({
    id: `dues-${userId}`,
    organizationId: 'org-oakville',
    duesScheduleId: scheduleId,
    billingPeriod: '2026',
    userId,
    memberName,
    amountDue: usd(DUES),
    amountPaid: '0.00',
    status: 'pending',
    dueDate: '2026-03-31T17:00:00Z',
    createdAt: NOW,
    updatedAt: NOW,
  }));

const summary = (): DuesSummary => {
  const open = dept.dues.filter((d) => d.status !== 'waived');
  const total = (key: 'amountDue' | 'amountPaid', rows = open) => rows.reduce((t, d) => t + Number(d[key]), 0);
  const expected = total('amountDue');
  const collected = total('amountPaid');
  return {
    totalExpected: usd(expected),
    totalCollected: usd(collected),
    totalOutstanding: usd(expected - collected),
    totalWaived: usd(
      total(
        'amountDue',
        dept.dues.filter((d) => d.status === 'waived')
      )
    ),
    collectionRate: expected > 0 ? Math.round((collected / expected) * 1000) / 10 : 0,
    membersPaid: dept.dues.filter((d) => d.status === 'paid').length,
    membersOverdue: 0,
    membersWaived: dept.dues.filter((d) => d.status === 'waived').length,
  };
};

const change = (id: string | undefined, fields: Partial<MemberDues>) => {
  const row = dept.dues.find((d) => d.id === id);
  return row ? Object.assign(row, fields) : new Refusal(404, 'Dues record not found');
};

const zeffyPayment: ZeffyPayment = {
  id: 'zp-1',
  zeffyPaymentId: 'zeffy-pay-1',
  zeffyCampaignId: 'zeffy-dues',
  campaignTitle: 'Oakville 2026 Dues',
  campaignCategory: 'Membership',
  zeffyStatus: 'succeeded',
  amount: usd(DUES),
  refundedAmount: '0.00',
  currency: 'USD',
  ticketCount: 1,
  paidAt: '2026-01-05T23:12:00Z',
  payerName: 'Mike Sullivan',
  state: 'unmatched',
  stateDetail: 'Waiting for a treasurer to confirm the member',
  appliedAmount: '0.00',
  updatedAt: NOW,
  awaitingDuesConfirmation: true,
};

const match: ZeffyDuesMatch = {
  zeffyPaymentId: 'zeffy-pay-1',
  netAmount: usd(DUES),
  currency: 'USD',
  payerName: 'Mike Sullivan',
  suggestedUserId: 'm-sullivan-m',
  candidates: MEMBERS.filter(([id]) => id.startsWith('m-sullivan')).map(([userId, name]) => ({
    userId,
    name,
    memberDuesId: `dues-${userId}`,
    balance: usd(DUES),
  })),
};

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-09-dues', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, NOW, {
    'GET dues-schedules': () => schedules,
    'GET dues-schedules/membership-type-options': () => [
      { id: 'active', name: 'Active' },
      { id: 'associate', name: 'Associate' },
      { id: 'life', name: 'Life' },
    ],
    'GET dues': ({ query }) => dept.dues.filter((d) => !query.get('status') || d.status === query.get('status')),
    'GET dues/summary': summary,
    'POST dues-schedules': ({ body }) => {
      const made: DuesSchedule = {
        id: 'schedule-2026',
        organizationId: 'org-oakville',
        name: String(body.name),
        amount: String(body.amount),
        frequency: 'annual',
        dueDate: String(body.dueDate),
        gracePeriodDays: Number(body.gracePeriodDays ?? 0),
        lateFeeAmount: String(body.lateFeeAmount ?? '0.00'),
        fiscalYearId: FY26,
        appliesToMembershipTypes: null,
        termsEffectiveAt: NOW,
        isActive: true,
        createdBy: TREASURER.id,
        createdAt: NOW,
        updatedAt: NOW,
      };
      schedules.push(made);
      return made;
    },
    'GET dues-schedules/:id/periods': () => [
      { key: '2026', label: '2026', dueDate: '2026-03-31', membersBilled: dept.dues.length, suggested: true },
      { key: '2027', label: '2027', dueDate: '2027-03-31', membersBilled: 0, suggested: false },
    ],
    'POST dues-schedules/:id/generate': ({ params }) => {
      const made = bill(params.id ?? '').filter((d) => !dept.dues.some((have) => have.userId === d.userId));
      dept.dues.push(...made);
      return { generated: made.length, exempt: 0 };
    },
    'PUT dues/:id': ({ params, body }) =>
      change(params.id, {
        amountPaid: usd(Math.min(Number(body.amountPaid), DUES)),
        status: 'paid',
        paidDate: NOW,
        paymentMethod: String(body.paymentMethod),
        transactionReference: String(body.transactionReference),
      }),
    'POST dues/:id/waive': ({ params, body }) =>
      change(params.id, {
        status: 'waived',
        waivedBy: TREASURER.id,
        waivedAt: NOW,
        waiveReason: String(body.reason),
      }),
    'POST dues/:id/unwaive': ({ params }) => change(params.id, { status: 'pending' }),
  });
  await serve(page, 'grants', {
    'GET campaigns': () => [],
    'GET fundraising-events': () => [],
    'GET zeffy/status': () => ({
      connected: true,
      webhookConfigured: true,
      lastSyncAt: NOW,
      stateCounts: { [zeffyPayment.state]: 1 },
    }),
    'GET zeffy/links': () => [],
    'GET zeffy/campaigns': () => [
      {
        id: 'zeffy-dues',
        title: 'Oakville 2026 Dues',
        category: 'Membership',
        isArchived: false,
        raised: usd(DUES),
        currency: 'USD',
        link: {
          id: 'link-1',
          zeffyCampaignId: 'zeffy-dues',
          targetType: 'dues_schedule',
          targetId: 'schedule-2026',
          targetName: '2026 Annual Dues',
          applyFrom: '2026-01-02T16:00:00Z',
          createdAt: NOW,
          updatedAt: NOW,
        },
      },
    ],
    'GET zeffy/payments': () => ({ items: [zeffyPayment], total: 1 }),
    'GET zeffy/payments/:id/dues-match': () => match,
    'POST zeffy/payments/:id/confirm-dues': () =>
      Object.assign(zeffyPayment, {
        state: 'applied',
        stateDetail: null,
        appliedTargetType: 'dues_schedule',
        appliedAmount: usd(DUES),
        awaitingDuesConfirmation: false,
      }),
  });

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const rowOf = (name: string) => main.locator('tbody tr').filter({ hasText: name });
  const generate = main.getByRole('button', { name: 'Generate dues' });
  await open(page, '/finance', main.getByRole('heading', { name: 'Budget Health' }), 'header');

  await recordShots(page, '17-treasurer-09-dues', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
    });

    await shot('schedule', async () => {
      await goTo(page, 'Dues');
      await tap(page, main.getByRole('button', { name: 'New schedule' }).first());
      await type(page, dialog.locator('#dues-schedule-name'), '2026 Annual Dues', 20);
      await type(page, dialog.locator('#dues-schedule-amount'), '85', 40);
      await pickDate(page, dialog.locator('#dues-schedule-due-date'), '2026-03-31');
      await type(page, dialog.locator('#dues-schedule-grace'), '30', 40);
      await type(page, dialog.locator('#dues-schedule-late-fee'), '10', 40);
      await centre(page, dialog.getByText('Associate', { exact: true }));
      await page.waitForTimeout(800);
      await tap(page, dialog.getByRole('button', { name: 'Create schedule' }));
      await expect(dialog).toBeHidden();
    });

    await shot('generate', async () => {
      await expect(generate).toBeVisible();
      await ring(page, main.getByText('No dues records found'), 2600);
      await tap(page, generate);
      await expect(dialog.getByLabel('Period to bill')).toBeVisible();
      await ring(page, dialog.getByLabel('Period to bill'), 1600);
      await tap(page, dialog.getByRole('button', { name: 'Generate dues' }));
      await expect(rowOf('Avery Collins')).toBeVisible();
      await centre(page, rowOf('Avery Collins'));
    });

    await shot('again', async () => {
      await centre(page, generate);
      await ring(page, generate, 2600);
    });

    await shot('payment', async () => {
      await tap(page, main.getByRole('button', { name: /^Record payment for .*Collins/ }));
      await type(page, dialog.locator('#dues-payment-amount'), '100', 140);
      await choose(page, dialog.locator('#dues-payment-method'), 'check');
      await type(page, dialog.locator('#dues-payment-reference'), '1187', 160);
      await ring(page, dialog.locator('#dues-payment-reference'), 3200);
    });

    await shot('extra', async () => {
      await tap(page, dialog.locator('button[type="submit"]'));
      const donation = page.getByRole('button', { name: 'Record with donation' });
      await expect(donation).toBeVisible();
      await page.waitForTimeout(2600);
      await tap(page, donation);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });

    await shot('waive', async () => {
      await tap(page, main.getByRole('button', { name: /^Waive the dues for .*Hayes/ }));
      await page.waitForTimeout(1800);
      await type(page, dialog.getByLabel('Reason'), 'On leave this year', 60);
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Waive dues' }));
      await expect(rowOf('Morgan Hayes')).toContainText('Waived');
    });

    await shot('unwaive', async () => {
      await tap(page, main.getByRole('button', { name: /^Reverse waiver for .*Hayes/ }));
      await type(page, dialog.getByLabel('Why are you reversing it?'), 'Wrong member', 35);
      await tap(page, dialog.getByRole('button', { name: 'Reverse waiver' }));
      await expect(rowOf('Morgan Hayes')).not.toContainText('Waived');
    });

    await shot(
      'own',
      async () => {
        await centre(page, rowOf(nameOf(TREASURER)));
        await ring(page, rowOf(nameOf(TREASURER)), 2800);
      },
      async () => {
        await open(page, '/grants/zeffy', main.getByRole('heading', { name: 'Payments' }));
        await settle(page);
      }
    );

    await shot('zeffy', async () => {
      await page.waitForTimeout(2200);
      const confirm = main.getByRole('button', { name: 'Confirm member dues for Mike Sullivan' });
      await centre(page, confirm);
      await ring(page, confirm, 2400);
    });

    await shot('match', async () => {
      await tap(page, main.getByRole('button', { name: 'Confirm member dues for Mike Sullivan' }));
      const member = dialog.locator('#zeffy-confirm-member');
      await ring(page, member, 1800);
      await choose(page, member, 'm-sullivan');
      await page.waitForTimeout(700);
      await tap(page, dialog.getByRole('button', { name: 'Credit dues' }));
      await expect(dialog).toBeHidden();
    });
  });
});
