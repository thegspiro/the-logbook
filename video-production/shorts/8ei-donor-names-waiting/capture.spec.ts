import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  SHOWN_ORIGIN,
  VIDEO_ROOT,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8EI — "Donor Names Waiting for Review", on a phone (handbook 12,
 * "When names are waiting").
 *
 * Grants & Fundraising › Campaigns. Two Active campaigns are marked for the
 * public website and set to show approved names: Rescue Equipment Fund has
 * two names waiting and one approved, Station 2 Turnout Gear one waiting. The
 * page's note reads "3 donor names are waiting for review in 2 campaigns",
 * and Rescue Equipment Fund's card carries "2 names to review" beside its
 * Public website button. The mocked `GET /grants/public-names/waiting`
 * answers from the names' own state, as the server's `waiting_names` does,
 * so the note and badges are the page's reading of it.
 *
 * Public website opens the campaign's dialog; under Names to review, Lena
 * Alvarez is approved. The Approve button is asserted to PUT exactly `{name,
 * decision: 'approved'}` to that gift, once, and the body is read by the
 * backend's own CampaignPublicNameDecision (notice.py), which must accept it.
 * The page reads the count again: after Cancel, the badge says "1 name to
 * review" and the note "2 donor names ... in 2 campaigns".
 *
 * Then the morning's email, as Robin Castillo gets it. notice.py runs the
 * backend's own `_public_name_notices` for the three names waiting, on three
 * mornings, for two managers, one of whom has Grants and fundraising
 * reminders off. Asserted: the first morning sends one email, to Robin only,
 * subject "3 donor names are waiting for review", a line per campaign, an Open
 * Campaigns button on the `.invalid` decoy origin, and no donor name anywhere
 * in it or in the sent-log; the second morning, nothing new, sends nothing;
 * the third, after one more gift, sends again with the new total.
 *
 * Every name, address and figure is invented. Every GET the signIn fixtures'
 * catch-all answers with `{}` is recorded and fails the capture.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const PERMISSIONS = [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'];
const OFFICER = {
  ...TEST_USER,
  username: 'rcastillo',
  email: 'robin.castillo@example.com',
  first_name: 'Robin',
  last_name: 'Castillo',
  permissions: PERMISSIONS,
};
const DEPARTMENT = 'Oakville Fire Department';
const CAMPAIGNS_LINK = `${SHOWN_ORIGIN}/grants/campaigns`;

/** A day `from` or more days back whose day of the month has two digits. */
function pastDay(from: number): Date {
  for (let back = from; back < from + 40; back += 1) {
    const day = zoneDay(-back);
    if (day.getUTCDate() >= 10) return day;
  }
  throw new Error('no two-digit day found');
}
const giftOn = (from: number) => zoned(pastDay(from), 10, 15).toISOString();
const STAMP = zoned(pastDay(60), 9, 0).toISOString();

const campaign = (id: string, name: string, extra: Record<string, unknown>) => ({
  id,
  organizationId: 'org-1',
  name,
  description: null as string | null,
  campaignType: 'equipment',
  goalAmount: 40000,
  currentAmount: 12450,
  startDate: STAMP.slice(0, 10),
  endDate: null as string | null,
  status: 'active',
  publicPageEnabled: true,
  publicShowGoal: true,
  publicShowRaised: true,
  publicShowProgress: false,
  publicDonorDisplay: 'names',
  publicPageUrl: null,
  publicSlug: null as string | null,
  heroImageUrl: null,
  thankYouMessage: null,
  allowAnonymous: true,
  minimumDonation: null,
  suggestedAmounts: null,
  isRestricted: false,
  restrictionPurpose: null as string | null,
  active: true,
  createdBy: TEST_USER.id,
  createdAt: STAMP,
  updatedAt: STAMP,
  ...extra,
});

const RESCUE = campaign('cmp-rescue', 'Rescue Equipment Fund', {
  description: 'New extrication tools and rope rescue gear for Rescue 1.',
  publicSlug: 'rescue-equipment-fund',
});
const GEAR = campaign('cmp-gear', 'Station 2 Turnout Gear', {
  description: 'Two new sets of turnout gear for Station 2.',
  goalAmount: 9000,
  currentAmount: 2150,
  publicSlug: 'station-2-turnout-gear',
});

interface Name {
  donationId: string;
  name: string;
  donationDate: string;
  status: 'pending' | 'approved' | 'declined';
}

const state = {
  names: {
    [RESCUE.id]: [
      { donationId: 'don-bell', name: 'Marcus Bell', donationDate: giftOn(9), status: 'approved' },
      { donationId: 'don-alvarez', name: 'Lena Alvarez', donationDate: giftOn(2), status: 'pending' },
      { donationId: 'don-whitfield', name: 'The Whitfield Family', donationDate: giftOn(1), status: 'pending' },
    ] as Name[],
    [GEAR.id]: [{ donationId: 'don-raman', name: 'Priya Raman', donationDate: giftOn(1), status: 'pending' }] as Name[],
  } as Record<string, Name[]>,
  puts: [] as { path: string; body: unknown }[],
  otherWrites: [] as string[],
  waitingReads: 0,
  unmocked: new Set<string>(),
};

const DONORS = Object.values(state.names).flatMap((rows) => rows.map((row) => row.name));
const EXTRA = ['cmp-gear', 'don-torres', 'Jamie Torres'] as const;

/** What `waiting_names` answers: campaigns with a name pending, by name. */
const waitingNow = () =>
  [RESCUE, GEAR]
    .map((c) => ({
      campaign_id: c.id,
      campaign_name: c.name,
      gifts: (state.names[c.id] ?? []).filter((n) => n.status === 'pending').map((n) => [n.donationId, n.name]),
    }))
    .filter((c) => c.gifts.length > 0)
    .sort((a, b) => a.campaign_name.localeCompare(b.campaign_name));

interface Mail {
  to: string[];
  subject: string;
  html: string;
  text: string;
}
interface Notices {
  first: { count: number; emails: Mail[] };
  unchanged: { count: number };
  new_gift: { count: number; subjects: string[]; to: string[][] };
  log: { recipient: string; metadata: { gifts: Record<string, string> } }[];
}

function backend(args: string[]): unknown {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8ei-donor-names-waiting', 'notice.py');
  const run = spawnSync(python, ['-I', script, ...args], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`notice.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout);
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The email as a manager's phone shows it, with a plain message header. Links do not navigate. */
function inbox(mail: Mail): string {
  const header =
    '<section aria-label="Message headers" style="background:#ffffff;border-bottom:1px solid #d1d5db;' +
    "padding:14px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#475569;font-size:13px;\">" +
    `<h1 style="margin:0 0 8px 0;font-size:17px;line-height:1.3;color:#0f172a;">${escape(mail.subject)}</h1>` +
    `<p style="margin:2px 0;"><strong>From:</strong> ${DEPARTMENT} &lt;no-reply@oakville-fire.example.org&gt;</p>` +
    `<p style="margin:2px 0;"><strong>To:</strong> Robin Castillo &lt;${OFFICER.email}&gt;</p>` +
    `<p style="margin:2px 0;"><strong>Received:</strong> today, 8:20 AM</p></section>` +
    "<script>document.addEventListener('click',(e)=>{if(e.target.closest('a'))e.preventDefault();});</script>";
  const html = mail.html.replace(/<body([^>]*)>/, (m) => `${m}${header}`);
  if (html === mail.html) throw new Error('the email has no <body> to put the header in');
  return html;
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, mail: Mail) {
  await page.route('**/reminder-email', (route) => route.fulfill({ contentType: 'text/html', body: inbox(mail) }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants', 'public_info'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/grants/public-names/waiting', (route) => {
    state.waitingReads += 1;
    return json(
      route,
      waitingNow().map((c) => ({ campaignId: c.campaign_id, waiting: c.gifts.length }))
    );
  });
  await page.route('**/api/v1/grants/campaigns**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/grants\/campaigns/, '');
    const method = req.method();
    if (path === '' && method === 'GET') return json(route, [RESCUE, GEAR]);
    const list = /^\/([a-z-]+)\/public-names$/.exec(path);
    if (list && method === 'GET') return json(route, state.names[list[1] ?? ''] ?? []);
    const one = /^\/([a-z-]+)\/public-names\/([a-z-]+)$/.exec(path);
    if (one && method === 'PUT') {
      const body = req.postDataJSON() as { name: string; decision: Name['status'] };
      state.puts.push({ path, body });
      const row = (state.names[one[1] ?? ''] ?? []).find((n) => n.donationId === one[2]);
      if (!row || row.name !== body.name) return json(route, { detail: 'The name has changed' }, 409);
      row.status = body.decision;
      return json(route, row);
    }
    if (method !== 'GET') state.otherWrites.push(`${method} ${path}`);
    return route.fallback();
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ei-donor-names-waiting', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  // The morning's notice, from the names waiting before anyone reviews them.
  const notices = backend([
    'notice',
    SHOWN_ORIGIN,
    DEPARTMENT,
    ZONE,
    JSON.stringify(waitingNow()),
    JSON.stringify(EXTRA),
  ]) as Notices;
  expect(notices.first.count).toBe(1);
  expect(notices.first.emails).toHaveLength(1);
  const mail = notices.first.emails[0] as Mail;
  expect(mail.to).toEqual([OFFICER.email]);
  expect(mail.subject).toBe('3 donor names are waiting for review');
  expect(mail.text).toContain('3 donor names are waiting for review before they can be shown on the public website.');
  expect(mail.text).toContain('Rescue Equipment Fund: 2 waiting\nStation 2 Turnout Gear: 1 waiting\n');
  expect(mail.text).toContain(`Open Campaigns: ${CAMPAIGNS_LINK}`);
  expect(mail.html).toContain(`href="${CAMPAIGNS_LINK}"`);
  for (const donor of [...DONORS, EXTRA[2]]) {
    expect(mail.html).not.toContain(donor);
    expect(mail.text).not.toContain(donor);
    expect(JSON.stringify(notices.log)).not.toContain(donor);
  }
  expect(notices.log.map((row) => row.recipient)).toEqual(['user-castillo']);
  expect(Object.keys(notices.log[0]?.metadata.gifts ?? {}).sort()).toEqual([
    'don-alvarez',
    'don-raman',
    'don-whitfield',
  ]);
  expect(notices.unchanged.count).toBe(0);
  expect(notices.new_gift).toEqual({
    count: 1,
    subjects: ['4 donor names are waiting for review'],
    to: [[OFFICER.email]],
  });

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, mail);
  await page.goto('/grants/campaigns');
  await settle(page);

  const main = page.getByRole('main');
  const note = main.getByRole('status').filter({ hasText: /donor names? (is|are) waiting for review in/ });
  const card = main.locator('div.card').filter({ has: page.getByRole('heading', { name: RESCUE.name, exact: true }) });
  const open = card.getByRole('button', { name: `Public website for ${RESCUE.name}` });
  const badge = card.getByText(/^\d+ names? to review$/);
  const dialog = page.getByRole('dialog');
  const review = dialog.getByRole('region', { name: 'Names to review' });
  const approve = review.getByRole('button', { name: 'Approve Lena Alvarez' });
  const headers = page.getByRole('region', { name: 'Message headers' });

  await expect(note).toHaveText(
    '3 donor names are waiting for review in 2 campaigns. A name is not shown on the public website until it is approved: open Public website on a campaign marked below.'
  );
  await expect(badge).toHaveText('2 names to review');
  await expect(
    main
      .locator('div.card')
      .filter({ has: page.getByRole('heading', { name: GEAR.name, exact: true }) })
      .getByText('1 name to review', { exact: true })
  ).toBeAttached();

  await recordShots(page, '8ei-donor-names-waiting', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
      await centre(page, note);
    });

    await shot('badge', async () => {
      await page.waitForTimeout(400);
      await centre(page, badge);
    });

    await shot('review', async () => {
      await tap(page, open);
      await expect(dialog.getByRole('heading', { name: `${RESCUE.name} on the public website` })).toBeVisible();
      await expect(review.getByText('2 names are waiting for review.')).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, review.getByRole('heading', { name: 'Names to review' }));
      await page.waitForTimeout(1500);
      await centre(page, review.getByText('Lena Alvarez', { exact: true }));
    });

    await shot('approve', async () => {
      await page.waitForTimeout(500);
      const reads = state.waitingReads;
      await tap(page, approve);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({
        path: '/cmp-rescue/public-names/don-alvarez',
        body: { name: 'Lena Alvarez', decision: 'approved' },
      });
      await expect(review.getByText('1 name is waiting for review.')).toBeVisible();
      await expect(approve).toHaveCount(0);
      await expect.poll(() => state.waitingReads).toBe(reads + 1);
    });

    await shot(
      'drops',
      async () => {
        await page.waitForTimeout(600);
        await tap(page, dialog.getByRole('button', { name: 'Cancel', exact: true }));
        await expect(dialog).toHaveCount(0);
        await expect(badge).toHaveText('1 name to review');
        await expect(note).toContainText('2 donor names are waiting for review in 2 campaigns.');
        await centre(page, badge);
      },
      async () => {
        await page.goto('/reminder-email');
        await headers.waitFor();
        await settle(page);
      }
    );

    await shot('email', async () => {
      await expect(headers.getByRole('heading', { name: mail.subject })).toBeVisible();
      await page.waitForTimeout(2500);
      await centre(page, page.getByText('Rescue Equipment Fund: 2 waiting').first());
    });

    await shot('repeat', async () => {
      await page.waitForTimeout(1200);
      await centre(page, page.getByRole('link', { name: 'Open Campaigns' }).first());
    });
  });

  const decided = backend(['decision', JSON.stringify(state.puts[0]?.body)]) as { ok: boolean; fields: unknown };
  expect(decided).toEqual({ ok: true, fields: { name: 'Lena Alvarez', decision: 'approved' } });
  expect(state.puts).toHaveLength(1);
  expect(state.otherWrites).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
