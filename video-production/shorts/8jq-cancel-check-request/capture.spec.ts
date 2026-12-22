import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8JQ — "Withdrawing or Cancelling a Check Request", on a phone.
 *
 * First a member holding only finance.request (Morgan Hale, invented) opens
 * their own draft, CK-<year>-0012, $212.40 to Example Tire & Wheel Co.
 * CheckRequestDetailPage offers Withdraw Request (a draft the viewer may act
 * on as its requester) beside Submit for Approval. Its confirmation,
 * "Withdraw this request?", reads "<number> is closed and nobody is asked to
 * approve it. It cannot be reopened." with Keep it and Withdraw request; the
 * toast is "Request withdrawn" and the refetched page reads Cancelled.
 *
 * Then, off camera in the withdrawn shot's `then`, the Treasurer (Avery
 * Quinn, finance.view and finance.manage) is signed in and opens a submitted
 * request someone else raised, CK-<year>-0015, $640.00 to Example Radio
 * Repair LLC, Pending Approval at a Chief Review step waiting on the Fire
 * Chief position. A finance manager is offered Cancel Request on any request
 * from Draft to Approved; its confirmation "Cancel this check request?" says
 * any outstanding approval is withdrawn, emailed approval links stop working,
 * and nothing is reversed. The toast is "Check request cancelled"; the page
 * reads Cancelled and the Chief Review step Skipped.
 *
 * The stand-in server applies the cancel endpoint (finance.request or
 * finance.manage; _requester_scope: without finance.manage the caller acts
 * on their own requests only, another member's answering 404) and
 * FinanceService.cancel_check_request: a locked fiscal year refused; an
 * issued check refused ("An issued check is voided, not cancelled"); a
 * denied, voided or cancelled one refused ("This check request is already
 * closed"); a requester past draft refused ("You can withdraw your own
 * request only while it is a draft; ask the finance office to cancel a
 * submitted request"); then status cancelled and every pending step skipped
 * (_terminate_entity_pending_steps). Neither request was approved, so no
 * grant reservation is released.
 *
 * Asserted: exactly two writes, in order — POST .../<draft>/cancel by the
 * member and POST .../<submitted>/cancel by the Treasurer, each with no query
 * and no body — and nothing else; both dialogs' text; the toasts, badges and
 * buttons; the Skipped step; no GET left unmocked. Every name and amount is
 * invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const MEMBER = {
  ...TEST_USER,
  id: 'member-mhale',
  username: 'mhale',
  email: 'morgan.hale@example.com',
  first_name: 'Morgan',
  last_name: 'Hale',
  full_name: 'Morgan Hale',
  display_name: 'Morgan Hale',
  permissions: ['finance.request'],
};
const TREASURER = {
  ...TEST_USER,
  id: 'member-aquinn',
  username: 'aquinn',
  email: 'avery.quinn@example.com',
  first_name: 'Avery',
  last_name: 'Quinn',
  full_name: 'Avery Quinn',
  display_name: 'Avery Quinn',
  permissions: ['finance.view', 'finance.manage'],
};
// UUID-shaped, as the backend's are: the breadcrumb trail skips an id only in that shape.
const DRAFT_ID = 'c0000000-0000-4000-8000-000000000012';
const SUBMITTED_ID = 'c0000000-0000-4000-8000-000000000015';
const LINE = 'bud-apparatus-maintenance';
const cancelPath = (id: string) => `/api/v1/finance/check-requests/${id}/cancel`;

type Who = 'member' | 'treasurer';
const person = (who: Who) => (who === 'member' ? MEMBER : TREASURER);

interface Stored {
  id: string;
  number: string;
  requestedBy: string;
  payeeName: string;
  amount: string;
  purpose: string;
  status: string;
  created: string;
  submitted: string | null;
  steps: { id: string; name: string; label: string; status: string }[];
}

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  return {
    year,
    now: zoned(today, 10, 0),
    fyId: `fy-${String(year)}`,
    fyName: `FY ${String(year)}`,
    yearLocked: false,
    draftCreated: zoned(zoneDay(-1), 16, 20).toISOString(),
    submittedCreated: zoned(zoneDay(-3), 9, 40).toISOString(),
    submittedAt: zoned(zoneDay(-3), 9, 45).toISOString(),
  };
}
type Fixtures = ReturnType<typeof fixtures>;

const state = {
  who: 'member' as Who,
  requests: [] as Stored[],
  posts: [] as { path: string; query: Record<string, string>; body: string | null; who: Who }[],
  writes: [] as string[],
  previews: [] as string[],
  unmocked: new Set<string>(),
};

function seed(f: Fixtures) {
  state.requests = [
    {
      id: DRAFT_ID,
      number: `CK-${String(f.year)}-0012`,
      requestedBy: MEMBER.id,
      payeeName: 'Example Tire & Wheel Co.',
      amount: '212.40',
      purpose: 'Two front tires for the utility truck',
      status: 'draft',
      created: f.draftCreated,
      submitted: null,
      steps: [],
    },
    {
      id: SUBMITTED_ID,
      number: `CK-${String(f.year)}-0015`,
      requestedBy: 'member-jcastellano',
      payeeName: 'Example Radio Repair LLC',
      amount: '640.00',
      purpose: 'Repair of two portable radios',
      status: 'pending_approval',
      created: f.submittedCreated,
      submitted: f.submittedAt,
      steps: [{ id: 'asr-chief-review', name: 'Chief Review', label: 'Fire Chief position', status: 'pending' }],
    },
  ];
}

/** CheckRequestResponse; the detail endpoint adds the approval steps. */
function requestRow(r: Stored, withSteps: boolean) {
  return {
    id: r.id,
    organizationId: ORG,
    requestNumber: r.number,
    requestedBy: r.requestedBy,
    fiscalYearId: `fy-${r.number.slice(3, 7)}`,
    budgetId: LINE,
    functionalClass: null,
    effectiveFunctionalClass: 'program',
    fundCampaignId: null,
    fundName: null,
    grantBudgetItemId: null,
    grantTitle: null,
    grantLineName: null,
    fundShortfall: null,
    grantWarnings: [],
    coverBudgetId: null,
    coverBudgetName: null,
    grantPortion: null,
    coverPortion: null,
    coverApproval: null,
    isAdvance: false,
    raisedBy: null,
    payeeName: r.payeeName,
    payeeAddress: null,
    amount: r.amount,
    memo: null,
    purpose: r.purpose,
    status: r.status,
    approvedBy: null,
    approvedAt: null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    denialReason: null,
    checkNumber: null,
    checkDate: null,
    voidedAt: null,
    qbExportedAt: null,
    qbVoidExportedAt: null,
    expenseReportId: null,
    expenseReportNumber: null,
    notes: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    receiptRequired: true,
    createdAt: r.created,
    updatedAt: r.submitted ?? r.created,
    approvalSteps: withSteps
      ? r.steps.map((s, i) => ({
          id: s.id,
          chainId: 'ch-check-requests',
          stepId: `step-${s.id}`,
          entityType: 'check_request',
          entityId: r.id,
          status: s.status,
          assignedTo: null,
          actedBy: null,
          actedAt: null,
          notes: null,
          stepName: s.name,
          stepOrder: i + 1,
          createdAt: r.submitted,
          assigneeLabel: s.label,
          // The Treasurer is not the Chief: no Approve or Deny here.
          canAct: false,
          requiresOverride: false,
        }))
      : [],
  };
}

/** get_check_request, scoped as _requester_scope scopes it. */
function visible(id: string): Stored | undefined {
  const r = state.requests.find((x) => x.id === id);
  if (!r) return undefined;
  const scope = state.who === 'treasurer' ? null : person(state.who).id;
  return scope === null || r.requestedBy === scope ? r : undefined;
}

/** The cancel endpoint, then FinanceService.cancel_check_request. */
function cancel(f: Fixtures, id: string): { status: number; body: unknown } {
  const requesterScoped = state.who !== 'treasurer';
  const r = visible(id);
  if (!r) return { status: requesterScoped ? 404 : 400, body: { detail: 'Check request not found' } };
  if (f.yearLocked)
    return { status: 400, body: { detail: `${f.fyName} is locked; its records can no longer change.` } };
  if (r.status === 'issued') return { status: 400, body: { detail: 'An issued check is voided, not cancelled' } };
  if (['denied', 'voided', 'cancelled'].includes(r.status)) {
    return { status: 400, body: { detail: 'This check request is already closed' } };
  }
  if (requesterScoped && r.status !== 'draft') {
    return {
      status: 400,
      body: {
        detail:
          'You can withdraw your own request only while it is a draft; ask the finance office to cancel a submitted request',
      },
    };
  }
  r.status = 'cancelled';
  // _terminate_entity_pending_steps: skipped, email tokens revoked.
  for (const s of r.steps) if (s.status === 'pending') s.status = 'skipped';
  // The endpoint returns the row without its approval steps.
  return { status: 200, body: requestRow(r, false) };
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a finance request that no route
  // below answered would otherwise get the signIn fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/auth/me', (route) => json(route, person(state.who)));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training', 'finance'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  // Never sent to QuickBooks: no posting to note.
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  // preview_request_route, for the draft: the department's one check-request chain.
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    state.previews.push(
      `${params.get('entity_type') ?? ''} ${params.get('amount') ?? ''} ${params.get('budget_id') ?? '-'}`
    );
    return json(route, {
      chainName: 'Check Requests',
      manual: false,
      steps: [
        {
          name: 'Chief Review',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Fire Chief position',
          autoApproved: false,
        },
      ],
      secondApproverRequired: false,
    });
  });

  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance/check-requests/'),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const rest = url.pathname.slice('/api/v1/finance/check-requests/'.length);
      const [id = '', action] = rest.split('/');
      if (action === undefined && req.method() === 'GET') {
        const r = visible(id);
        return r ? json(route, requestRow(r, true)) : json(route, { detail: 'Check request not found' }, 404);
      }
      if (action === 'cancel' && req.method() === 'POST') {
        state.posts.push({
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          body: req.postData(),
          who: state.who,
        });
        const out = cancel(f, id);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8jq-cancel-check-request', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();
  seed(f);
  const draft = state.requests[0];
  const submitted = state.requests[1];
  if (!draft || !submitted) throw new Error('no requests seeded');

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: MEMBER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const badge = (label: string) => main.locator('span.rounded-full', { hasText: new RegExp(`^${label}$`) });
  const heading = (r: Stored) => main.getByRole('heading', { name: r.payeeName, level: 1 });
  const withdrawButton = main.getByRole('button', { name: 'Withdraw Request', exact: true });
  const cancelButton = main.getByRole('button', { name: 'Cancel Request', exact: true });
  const withdrawDialog = page.getByRole('dialog', { name: 'Withdraw this request?' });
  const cancelDialog = page.getByRole('dialog', { name: 'Cancel this check request?' });
  const timeline = main.getByRole('heading', { name: 'Approval Timeline' });
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');

  // Off camera, the Treasurer's page once, so the dev server has built what
  // it draws before the shots reach it; then the member's draft.
  state.who = 'treasurer';
  await page.goto(`/finance/check-requests/${SUBMITTED_ID}`);
  await heading(submitted).waitFor();
  state.who = 'member';
  await page.goto(`/finance/check-requests/${DRAFT_ID}`);
  await heading(draft).waitFor();
  await main.locator('section[aria-labelledby="approval-route-heading"]').waitFor();
  await settle(page);

  await recordShots(page, '8jq-cancel-check-request', async (shot) => {
    await shot('hook', async () => {
      await expect(badge('Draft')).toBeVisible();
      await expect(main.getByText(draft.number, { exact: true })).toBeVisible();
      await expect(field('Amount')).toHaveText('$212.40');
      await expect(main.getByRole('button', { name: 'Submit for Approval' })).toBeVisible();
      await expect(withdrawButton).toBeVisible();
      await centre(page, heading(draft));
      await page.waitForTimeout(1500);
    });

    await shot('withdraw', async () => {
      expect(state.writes).toEqual([]);
      await tap(page, withdrawButton);
      await withdrawDialog.waitFor();
      await expect(withdrawDialog).toContainText(
        `${draft.number} is closed and nobody is asked to approve it. It cannot be reopened.`
      );
      await expect(withdrawDialog.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
      await expect(withdrawDialog.getByRole('textbox')).toHaveCount(0);
      await settle(page);
    });

    await shot(
      'withdrawn',
      async () => {
        await page.waitForTimeout(600);
        await tap(page, withdrawDialog.getByRole('button', { name: 'Withdraw request', exact: true }));
        await expect(withdrawDialog).toBeHidden();
        await expect(toast.filter({ hasText: 'Request withdrawn' })).toBeVisible();
        expect(state.posts).toEqual([{ path: cancelPath(DRAFT_ID), query: {}, body: null, who: 'member' }]);
        await expect(badge('Cancelled')).toBeVisible();
        await expect(withdrawButton).toHaveCount(0);
        await expect(main.getByRole('button', { name: 'Submit for Approval' })).toHaveCount(0);
        await centre(page, heading(draft));
      },
      async () => {
        // The Treasurer's phone: signed in as the finance office, on a
        // request another member submitted three days ago.
        state.who = 'treasurer';
        await page.goto(`/finance/check-requests/${SUBMITTED_ID}`);
        await heading(submitted).waitFor();
        await timeline.waitFor();
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await page.waitForTimeout(300);
      }
    );

    await shot('submitted', async () => {
      await expect(badge('Pending Approval')).toBeVisible();
      await expect(main.getByText(submitted.number, { exact: true })).toBeVisible();
      await expect(field('Amount')).toHaveText('$640.00');
      await expect(cancelButton).toBeVisible();
      await expect(withdrawButton).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Void Request' })).toHaveCount(0);
      await expect(main.getByText('Waiting on Fire Chief position.')).toBeVisible();
      await centre(page, heading(submitted));
      await page.waitForTimeout(2200);
      await centre(page, timeline);
      await page.waitForTimeout(1600);
      await centre(page, heading(submitted));
    });

    await shot('cancel', async () => {
      expect(state.writes).toEqual([`POST ${cancelPath(DRAFT_ID)}`]);
      await tap(page, cancelButton);
      await cancelDialog.waitFor();
      await expect(cancelDialog).toContainText(
        `${submitted.number} is closed for good: any approval still outstanding is withdrawn and emailed approval links stop working. No check has been issued, so nothing is reversed.`
      );
      await expect(cancelDialog).not.toContainText('expense report');
      await expect(cancelDialog.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible();
      await expect(cancelDialog.getByRole('textbox')).toHaveCount(0);
      await settle(page);
    });

    await shot('cancelled', async () => {
      await page.waitForTimeout(600);
      await tap(page, cancelDialog.getByRole('button', { name: 'Cancel request', exact: true }));
      await expect(cancelDialog).toBeHidden();
      await expect(toast.filter({ hasText: 'Check request cancelled' })).toBeVisible();
      expect(state.posts.slice(1)).toEqual([
        { path: cancelPath(SUBMITTED_ID), query: {}, body: null, who: 'treasurer' },
      ]);
      await expect(badge('Cancelled')).toBeVisible();
      await expect(cancelButton).toHaveCount(0);
      await page.waitForTimeout(1400);
      await centre(page, timeline);
      const step = main.getByText('Chief Review', { exact: true });
      await expect(step).toBeVisible();
      await expect(badge('Skipped')).toBeVisible();
      await expect(main.getByText('Waiting on Fire Chief position.')).toHaveCount(0);
    });

    await shot('issued', async () => {
      await centre(page, heading(submitted));
      await expect(badge('Cancelled')).toBeVisible();
      await expect(main.getByRole('button', { name: 'Void Request' })).toHaveCount(0);
      await page.waitForTimeout(1500);
    });
  });

  // The two cancels, and nothing else.
  expect(state.writes).toEqual([`POST ${cancelPath(DRAFT_ID)}`, `POST ${cancelPath(SUBMITTED_ID)}`]);
  expect(state.posts.map((p) => p.who)).toEqual(['member', 'treasurer']);
  expect(state.requests.map((r) => r.status)).toEqual(['cancelled', 'cancelled']);
  // The draft's route was previewed for its own amount and line.
  expect(state.previews.every((p) => p === `check_request 212.40 ${LINE}`)).toBe(true);
  expect([...state.unmocked]).toEqual([]);
});
