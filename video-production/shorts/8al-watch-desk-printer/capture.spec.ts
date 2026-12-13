import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8AL — "Print the Roster at the Watch Desk".
 *
 * On a phone, as an administrator: Settings → Label Printers with a Zebra in
 * the supply room and an ESC/POS receipt printer at the watch desk, both on
 * RFC 5737 documentation addresses. Send test label reaches the Zebra
 * (`POST /label-printers/{id}/test`). A shift's Print roster and a check
 * template's print button preview the document and send it to the receipt
 * printer (`POST /station-documents/print`, asserted for both). Last, a new
 * printer's Test connection is refused the way the server refuses an address
 * outside LABEL_PRINTER_ALLOWED_NETWORKS.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const printer = (id: string, name: string, extra: object) => ({
  id,
  name,
  location: null,
  port: 9100,
  dpi: 203,
  custom_width: null,
  custom_height: null,
  darkness: null,
  is_active: true,
  ...extra,
});

const PRINTERS = [
  printer('pr-zebra', 'Supply Room Zebra', {
    host: '192.0.2.40',
    language: 'zpl',
    label_format: 'zebra_2x1',
    location: 'Supply room',
    is_default: true,
  }),
  printer('pr-desk', 'Watch Desk Receipt', {
    host: '192.0.2.41',
    language: 'escpos',
    label_format: 'escpos_80mm',
    location: 'Watch desk',
    is_default: false,
  }),
];

const DAY = zoneDay(0);
const SHIFT = {
  id: 'shift-today',
  organization_id: 'org-1',
  shift_date: DAY.toISOString().slice(0, 10),
  start_time: zoned(DAY, 7, 0).toISOString(),
  end_time: zoned(DAY, 19, 0).toISOString(),
  apparatus_unit_number: 'Engine 1',
  apparatus_name: 'Engine 1',
  positions: [
    { position: 'officer', required: true },
    { position: 'driver', required: true },
    { position: 'firefighter', required: true },
    { position: 'firefighter', required: true },
  ],
  min_staffing: 4,
  attendee_count: 4,
  call_count: 0,
  is_finalized: false,
  created_at: '2026-11-01T12:00:00Z',
  updated_at: '2026-11-01T12:00:00Z',
};

const CREW: Array<[string, string]> = [
  ['Capt. Dana Smith', 'officer'],
  ['Riya Patel', 'driver'],
  ['Jordan Lee', 'firefighter'],
  ['Sam Ortiz', 'firefighter'],
];

const row = (left: string, right: string | null = null, extra: object = {}) => ({
  left,
  right,
  emphasis: false,
  checkbox: false,
  indent: 0,
  ...extra,
});

const ROSTER = {
  title: 'Shift Roster',
  subtitle: `${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(DAY).replace(',', '')} | 07:00-19:00 | Engine 1`,
  footer: null,
  sections: [
    {
      heading: 'Crew (4 of 4 minimum)',
      rows: [
        row('Capt. Dana Smith', 'Officer'),
        row('Riya Patel', 'Driver'),
        row('Jordan Lee', 'Firefighter'),
        row('Sam Ortiz (unconfirmed)', 'Firefighter'),
      ],
    },
    { heading: null, rows: [row('Shift officer', 'Capt. Dana Smith')] },
  ],
};

const box = (left: string, right: string | null = null) => row(left, right, { checkbox: true });
const SHEET = {
  title: 'Engine 1 Daily Check',
  subtitle: 'Engine 1 | start of shift',
  footer: '* required item',
  sections: [
    { heading: 'Cab', rows: [box('SCBA x4 *', 'par 4'), box('Thermal imager *'), box('Portable radios', 'par 4')] },
    { heading: 'Driver side 1', rows: [box('Halligan bar'), box('Flathead axe'), box('Tourniquets', 'par 4, min 2')] },
    {
      heading: 'Signed',
      rows: [row('Checked by: ______________________'), row('Date / time: _____________________')],
    },
  ],
};

const TEMPLATE = {
  id: 'tpl-engine-daily',
  organizationId: 'org-1',
  name: 'Engine 1 Daily Check',
  description: null,
  checkTiming: 'start_of_shift',
  templateType: 'equipment',
  apparatusType: 'engine',
  apparatusId: null,
  assignedPositions: [],
  isActive: true,
  compartments: [],
  createdAt: '2026-11-01T12:00:00Z',
  updatedAt: '2026-11-01T12:00:00Z',
};

const printed: Array<Record<string, unknown>> = [];
let testedId: string | null = null;
let probedHost: string | null = null;

async function mockPrinting(page: Page) {
  await page.route('**/api/v1/label-printers**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    if (path === '/label-printers/probe') {
      probedHost = (req.postDataJSON() as { host: string }).host;
      return json(
        route,
        { detail: `${probedHost} does not resolve to an operator-approved label-printer network.` },
        400
      );
    }
    const test = path.match(/^\/label-printers\/([^/]+)\/test$/);
    if (test) {
      testedId = test[1] ?? null;
      return json(route, {
        printer_id: testedId,
        printer_name: 'Supply Room Zebra',
        printer_errors: [],
        printer_warnings: [],
        status_known: true,
      });
    }
    return json(route, { printers: PRINTERS });
  });
  await page.route('**/api/v1/station-documents/**', async (route) => {
    const req = route.request();
    const body = req.postDataJSON() as Record<string, unknown>;
    const doc = body['document'] === 'shift_roster' ? ROSTER : SHEET;
    if (req.url().endsWith('/print')) {
      printed.push(body);
      return json(route, {
        printer_id: 'pr-desk',
        printer_name: 'Watch Desk Receipt',
        document: body['document'],
        title: doc.title,
        printer_errors: [],
        printer_warnings: [],
        status_known: true,
      });
    }
    return json(route, doc);
  });
  // The board behind the panel: today's shift on the week, nothing else.
  await page.route('**/api/v1/scheduling/calendar/**', (route) => json(route, [SHIFT]));
  await page.route('**/api/v1/apparatus-events/calendar**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/swap-requests**', (route) =>
    json(route, { items: [], total: 0, skip: 0, limit: 50 })
  );
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/bulk')) return json(route, { [SHIFT.id]: ['firefighter'] });
    return json(route, { positions: ['firefighter'], is_excluded: false });
  });
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT.id}/assignments`, (route) =>
    json(
      route,
      CREW.map(([user_name, position], i) => ({
        id: `a-${i}`,
        shift_id: SHIFT.id,
        user_id: `u-${i}`,
        user_name,
        position,
        assignment_status: i === 3 ? 'assigned' : 'confirmed',
      }))
    )
  );
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT.id}/attendance`, (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT.id}`, (route) => json(route, SHIFT));
  await page.route('**/api/v1/equipment-checks/templates**', (route) => json(route, [TEMPLATE]));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8al-watch-desk-printer', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, {
    permissions: [
      ...TEST_USER.permissions,
      'settings.manage',
      'scheduling.view',
      'scheduling.manage',
      'inventory.view',
      'inventory.check_manage',
    ],
  });
  await mockPrinting(page);
  await page.goto('/settings?tab=labelPrinters');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Print to receipt printer' });
  const card = (name: string) => seen(page.locator('.card-secondary').filter({ hasText: name }));

  const printFromPreview = async (title: string) => {
    await dialog.waitFor();
    const heading = seen(dialog.getByText(title, { exact: true }));
    await heading.waitFor();
    await page.waitForTimeout(1600);
    await tap(page, seen(dialog.getByRole('button', { name: 'Print', exact: true })));
    await seen(page.getByText('Sent to Watch Desk Receipt')).waitFor();
    await dialog.waitFor({ state: 'hidden' });
  };

  await recordShots(page, '8al-watch-desk-printer', async (shot) => {
    await shot('hook', async () => {
      const heading = seen(page.getByRole('heading', { name: 'Label Printers' }));
      await heading.waitFor();
      await centre(page, heading);
    });
    await shot('register', async () => {
      const zebra = card('Supply Room Zebra');
      await centre(page, zebra);
      await page.waitForTimeout(1200);
      await tap(page, zebra.getByRole('button', { name: 'Send test label' }));
      await seen(page.getByText('Test label sent to Supply Room Zebra')).waitFor();
      if (testedId !== 'pr-zebra') throw new Error(`the test label went to ${testedId}`);
      await centre(page, card('Watch Desk Receipt'));
    });
    await shot('roster', async () => {
      await offCamera(async () => {
        await page.goto(`/scheduling?shift=${SHIFT.id}`);
        await settle(page);
      });
      const button = seen(page.getByRole('button', { name: 'Print roster' }));
      await button.waitFor();
      await centre(page, button);
      await page.waitForTimeout(500);
      await tap(page, button);
      await printFromPreview('Shift Roster');
      if (printed[0]?.['document'] !== 'shift_roster' || printed[0]?.['record_id'] !== SHIFT.id)
        throw new Error(`the roster was not printed: ${JSON.stringify(printed)}`);
    });
    await shot('sheet', async () => {
      await offCamera(async () => {
        await page.goto('/inventory/admin/checklists');
        await settle(page);
      });
      const button = seen(page.getByRole('button', { name: 'Print Engine 1 Daily Check check sheet' }));
      await button.waitFor();
      await centre(page, button);
      await page.waitForTimeout(500);
      await tap(page, button);
      await printFromPreview('Engine 1 Daily Check');
      if (printed[1]?.['document'] !== 'apparatus_check_sheet' || printed[1]?.['record_id'] !== TEMPLATE.id)
        throw new Error(`the check sheet was not printed: ${JSON.stringify(printed)}`);
    });
    await shot('server', async () => {
      await offCamera(async () => {
        await page.goto('/settings?tab=labelPrinters');
        await settle(page);
      });
      const note = seen(page.getByText(/must be reachable from the server/));
      await note.waitFor();
      await centre(page, note);
    });
    await shot('allow', async () => {
      const add = seen(page.getByRole('button', { name: 'Add a printer' }));
      await centre(page, add);
      await tap(page, add);
      const host = page.locator('#printer-host');
      await host.waitFor();
      await centre(page, host);
      await tap(page, host);
      await host.pressSequentially('192.0.2.50', { delay: 70 });
      await tap(page, seen(page.getByRole('button', { name: 'Test connection' })));
      await seen(page.getByText(/does not resolve to an operator-approved label-printer network/)).waitFor();
      if (probedHost !== '192.0.2.50') throw new Error(`the probe went to ${probedHost}`);
      await page.waitForTimeout(800);
    });
  });
});
