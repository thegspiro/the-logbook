import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_DEPARTMENT, TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, centre, decoyQr, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8BO — "Your Badge Has a New Code".
 *
 * On a portrait tablet, as an administrator (the E2E user holds
 * members.manage, one of the two badge-officer permissions). A tablet because
 * the Members page offers row selection and its Print ID Cards bulk bar only
 * from 768px up; a phone's member list has neither.
 *
 * Jamie Castillo's ID card opens the short. Members → tick three → Print ID
 * Cards → Download (`POST /member-id-cards/pdf`, asserted). The Accept old
 * badges switch is pressed and its confirmation answered Keep accepting, so the
 * setting is never written (asserted). Back on Jamie's card, Reissue badge
 * (`POST /member-badges/{id}/reissue`, asserted) swaps the code.
 *
 * Nothing on screen scans. Both badge codes use 0, 1, O, U and V, which the
 * server's alphabet leaves out (app/utils/member_badge.py), so neither is a
 * code the app could ever issue. The QR code is swapped for recorder.ts's
 * decoy, and the Code128 barcode is hidden from its first paint and replaced by
 * bars of widths no Code128 start or stop pattern, and no EAN/UPC guard, can be
 * read from.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

const ORG = 'org-1';
const DEMO_ID = 'member-3';
const FIRST_CODE = 'MB-4QU0VH1LXO';
const SECOND_CODE = 'MB-9RV1OU0LIE';

interface Member {
  id: string;
  organization_id: string;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  display_name: string;
  membership_number: string;
  rank: string;
  station: string;
  status: string;
  member_class: string;
  member_status: string;
}

const member = (n: number, first: string, last: string, rank: string): Member => ({
  id: `member-${n}`,
  organization_id: ORG,
  username: `${first}_${last}`.toLowerCase(),
  email: `${first}.${last}@example.com`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  display_name: `${first} ${last}`,
  membership_number: `OFD-${String(140 + n).padStart(4, '0')}`,
  rank,
  station: 'Station 2',
  status: 'active',
  member_class: 'operational',
  member_status: 'regular',
});

const ROSTER: Member[] = [
  member(1, 'Avery', 'Lindqvist', 'captain'),
  member(2, 'Bailey', 'Nakamura', 'lieutenant'),
  member(3, 'Jamie', 'Castillo', 'firefighter'),
  member(4, 'Quinn', 'Halvorsen', 'firefighter'),
  member(5, 'Rowan', 'Achebe', 'firefighter'),
];
const PRINTED = ROSTER.slice(2).map((m) => m.id);

const demo = ROSTER[2] ?? member(3, 'Jamie', 'Castillo', 'firefighter');

const state = {
  code: FIRST_CODE,
  reissues: [] as { url: string; body: string | null }[],
  pdfs: [] as unknown[],
  settingsWrites: [] as unknown[],
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mockBadges(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, ROSTER)
  );
  await page.route('**/api/v1/users/*/with-roles', (route) =>
    json(route, {
      ...demo,
      membership_type: 'active',
      service_since: '2019-04-01',
      emergency_contacts: [],
      roles: [],
      positions: [],
    })
  );
  // A rank ladder, so the card and the roster print "Firefighter", not the code.
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) =>
      json(
        route,
        [
          ['captain', 'Captain'],
          ['lieutenant', 'Lieutenant'],
          ['firefighter', 'Firefighter'],
        ].map(([code, name], i) => ({
          id: `rank-${code}`,
          organization_id: ORG,
          rank_code: code,
          display_name: name,
          description: null,
          sort_order: i,
          is_active: true,
          eligible_positions: null,
          default_permission_count: 0,
        }))
      )
  );
  // The card lists certifications only when there are some; none keeps the
  // short on the badge code.
  await page.route('**/api/v1/training/module-config/members/*/requirements', (route) =>
    json(route, { requirements_detail: [] })
  );
  await page.route('**/api/v1/organization/profile', (route) =>
    json(route, {
      name: TEST_DEPARTMENT,
      short_name: 'OFD',
      timezone: 'America/Chicago',
      phone: '',
      email: '',
      website: '',
      county: '',
      founded_year: null,
      logo: null,
      mailing_address: { line1: '', line2: '', city: '', state: '', zip: '' },
    })
  );
  await page.route('**/api/v1/labels/preview', (route) => {
    const { ids } = route.request().postDataJSON() as { ids: string[] };
    return json(route, {
      items: ROSTER.filter((m) => ids.includes(m.id)).map((m) => ({
        name: m.full_name,
        barcode_value: 'MB-DEMO',
        subtitle: null,
      })),
    });
  });
  await page.route('**/api/v1/member-id-cards/layout', (route) =>
    json(route, {
      orientation: 'landscape',
      sides: 'front',
      symbology: 'code128',
      certifications: false,
    })
  );
  await page.route('**/api/v1/member-id-cards/pdf', (route) => {
    state.pdfs.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      body: '%PDF-1.4\n%%EOF\n',
    });
  });
  await page.route('**/api/v1/member-badges/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/member-badges', '');
    if (path === '/settings') {
      if (req.method() === 'PUT') {
        state.settingsWrites.push(req.postDataJSON());
        return json(route, req.postDataJSON());
      }
      return json(route, { accept_legacy: true });
    }
    if (path === `/${DEMO_ID}/reissue` && req.method() === 'POST') {
      state.reissues.push({ url: path, body: req.postData() });
      state.code = SECOND_CODE;
      return json(route, { user_id: DEMO_ID, badge_code: state.code });
    }
    if (path === `/${DEMO_ID}`) return json(route, { user_id: DEMO_ID, badge_code: state.code });
    return json(route, { detail: 'Member not found' }, 404);
  });
}

/**
 * Keep the real Code128 barcode off every frame. JsBarcode draws into it as
 * soon as the code loads, before any shot could swap it, so it is hidden from
 * the first paint and a decoy sits beside it instead.
 */
async function hideBarcodes(page: Page) {
  await page.addInitScript(() => {
    const hide = () => {
      const style = document.createElement('style');
      style.textContent = '[data-testid="barcode"] { display: none !important; }';
      document.head.appendChild(style);
    };
    if (document.head) hide();
    else document.addEventListener('DOMContentLoaded', hide);
  });
}

/**
 * Put bars that look like a barcode beside the hidden real one. Every bar and
 * space is one to four modules wide, as in Code128, but no run of six matches
 * a Code128 start or stop pattern read either way, and no three
 * narrow elements follow one another (an EAN/UPC guard), so there is nothing
 * for a decoder to lock on to. Seeded, so a render is repeatable; a new seed
 * shows a new code after the reissue.
 */
async function decoyBarcode(container: Locator, seed: number) {
  await container.locator('[data-testid="barcode"]').waitFor({ state: 'attached', timeout: 8000 });
  await container.evaluate((root, start) => {
    root.querySelector('[data-decoy-barcode]')?.remove();
    const real = root.querySelector('[data-testid="barcode"]');
    if (!real?.parentElement) throw new Error('no barcode to replace');
    // Code128's three start patterns and its stop, read in either direction.
    const banned = ['211412', '211214', '211232', '233111', '214112', '412112', '232112', '211133'];
    let s = start >>> 0;
    const next = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 0x100000000;
    };
    const widths: number[] = [];
    while (widths.reduce((a, b) => a + b, 0) < 178) {
      const w = 1 + Math.floor(next() * 4);
      const tail = widths.slice(-5).join('') + String(w);
      const narrowRun = widths.slice(-2).every((v) => v === 1) && w === 1 && widths.length >= 2;
      if (banned.includes(tail) || narrowRun) continue;
      widths.push(w);
    }
    const unit = 2;
    let x = 0;
    const bars: string[] = [];
    widths.forEach((w, i) => {
      if (i % 2 === 0) bars.push(`<rect x="${x * unit}" y="0" width="${w * unit}" height="50"/>`);
      x += w;
    });
    const total = x * unit;
    const svg =
      `<svg data-decoy-barcode="1" width="${total}" height="50" viewBox="0 0 ${total} 50" class="mx-auto" ` +
      `style="max-width:100%;height:auto;display:block" shape-rendering="crispEdges">` +
      `<rect width="${total}" height="50" fill="#ffffff"/><g fill="#000000">${bars.join('')}</g></svg>`;
    real.insertAdjacentHTML('afterend', svg);
  }, seed);
}

test.use({
  viewport: { width: 820, height: 1180 },
  deviceScaleFactor: SCALE,
  timezoneId: 'America/Chicago',
});

test('capture 8bo-new-badge-code', async ({ page }) => {
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await hideBarcodes(page);
  await signIn(page, { permissions: TEST_USER.permissions });
  await mockBadges(page);
  await page.goto(`/members/${DEMO_ID}/id-card`);
  const codeBlock = page.getByTestId('barcode-container');
  await decoyBarcode(codeBlock, 0x8b0c0de1);
  await decoyQr(page.locator('#member-id-card svg:has(title)').locator('xpath=..'));
  await settle(page);

  const main = page.getByRole('main');
  await recordShots(page, '8bo-new-badge-code', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(400);
      await centre(page, codeBlock.getByText(demo.membership_number, { exact: true }));
    });
    await shot(
      'code',
      async () => {
        await centre(page, page.getByTestId('badge-code'));
      },
      async () => {
        await page.goto('/members');
        await settle(page);
      }
    );
    await shot('select', async () => {
      for (const m of ROSTER.slice(2)) {
        await tap(page, main.getByRole('checkbox', { name: `Select ${m.full_name}` }));
        await page.waitForTimeout(250);
      }
      await page.waitForTimeout(400);
      await tap(page, main.getByRole('button', { name: 'Print ID Cards' }));
      await main.getByRole('heading', { name: 'Print ID Cards' }).waitFor();
      await settle(page);
    });
    await shot('print', async () => {
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: /^Download 3 cards/ }));
      await page.getByText('ID card PDF downloaded').waitFor();
      await page.waitForTimeout(700);
    });
    await shot(
      'old',
      async () => {
        const toggle = main.getByRole('switch', { name: 'Accept old badges' });
        await centre(page, toggle);
        await page.waitForTimeout(1200);
        await tap(page, toggle);
        const dialog = page.getByRole('dialog');
        await dialog.getByText('Stop accepting old badges?').waitFor();
        await page.waitForTimeout(2600);
        await tap(page, dialog.getByRole('button', { name: 'Keep accepting' }));
        await dialog.waitFor({ state: 'hidden' });
      },
      async () => {
        await page.goto(`/members/${DEMO_ID}/id-card`);
        await decoyBarcode(codeBlock, 0x8b0c0de1);
        await decoyQr(page.locator('#member-id-card svg:has(title)').locator('xpath=..'));
        await settle(page);
      }
    );
    await shot('lost', async () => {
      await page.waitForTimeout(300);
      await tap(page, page.getByRole('button', { name: 'Reissue badge', exact: true }));
      await page.getByRole('dialog').getByText('Reissue this badge?').waitFor();
    });
    await shot('reissue', async () => {
      await page.waitForTimeout(1600);
      await tap(page, page.getByRole('dialog').getByRole('button', { name: 'Reissue badge', exact: true }));
      await page.getByTestId('badge-code').getByText(SECOND_CODE).waitFor();
      await decoyBarcode(codeBlock, 0x51ce2bad);
      await centre(page, page.getByTestId('badge-code'));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(300);
    });
  });

  await expect
    .poll(() => state.pdfs)
    .toEqual([
      {
        user_ids: PRINTED,
        orientation: 'landscape',
        sides: 'front',
        symbology: 'code128',
        certifications: false,
        test_card: false,
      },
    ]);
  await expect.poll(() => state.reissues).toEqual([{ url: `/${DEMO_ID}/reissue`, body: null }]);
  expect(state.settingsWrites).toEqual([]);
});
