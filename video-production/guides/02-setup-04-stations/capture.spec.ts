import { expect, test, type Locator, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * First-Time Setup, Chapter 6 — "Stations & Apparatus", on a landscape tablet.
 *
 * Oakville Fire Department (Fire Department, Central time, 400 Station Street)
 * has finished the first five steps, and Dana Whitfield, the System Owner
 * created in 02-setup-01-organization, is signed in. As in
 * 02-setup-03-positions, the wizard's draft (`onboarding-storage`) and session
 * (sessionStorage) are written off camera, the account is loaded through a
 * protected page, and the capture moves to /onboarding/stations with a
 * client-side navigation, as Continue on the positions step does.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - Stations is step 6 of 12 and Apparatus step 7 (config/steps.ts), not 5
 *   and 6.
 * - Headquarters is made at the organization step, named after the
 *   organization, numbered "Station 1", at the physical address or else the
 *   mailing one (OnboardingService._create_headquarters_facility). A station
 *   added here starts blank; nothing is copied from headquarters.
 * - A station needs only its name; a row with other details and no name stops
 *   Continue. Station numbers are unique per organization, so "Station 1" is
 *   refused with a 409 (_refuse_taken_station_numbers).
 * - Rows are drafted in localStorage as they are typed and reach the server
 *   only on Continue (or Skip, which saves an empty list). The save returns
 *   record ids, which the draft keeps so a resave after a lapsed session
 *   updates the same records (ONB2-12).
 * - An apparatus needs only its unit number; a blank name becomes the unit
 *   number on the server. Each riding-position press adds one seat, removed one
 *   at a time by index. The EMT chip is stored as the "ems" seat ranks grant,
 *   and the paramedic seat is cleared by certification, not by rank
 *   (shift_eligibility_service step 3b).
 * - The step does not place a unit at a station, and after setup units are
 *   edited on the Apparatus page under Operations (/apparatus-basic while the
 *   Apparatus module is off); stations under Locations, or Facilities when that
 *   module is on.
 *
 * Both saves are asserted by body and by session headers. Any onboarding
 * request this capture does not expect answers 404 and fails the run at the
 * end. Every name and number is invented, the phone number is in the 555-01xx
 * fictional range, and every email is at example.com.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const SESSION = 'onboarding-session-video';
const CSRF = 'csrf-video';
const ORG_ID = 'org-1';
const ENABLED_MODULES = ['members', 'events', 'documents', 'forms'];

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

const STATION_2 = {
  name: 'Maple Ridge Station',
  number: 'Station 2',
  address: '1820 Maple Ridge Road',
  city: 'Oakville',
  state: 'IL',
  zip: '62999',
  phone: '217-555-0142',
};
const STATION_RECORD_ID = '7d1e4c2a-90b3-4f5d-8e61-0000000000a2';

interface Unit {
  unit: string;
  name: string;
  type: string;
  staffing: number;
  seats: string[];
}

const UNITS: Unit[] = [
  {
    unit: 'E-11',
    name: 'Engine 11',
    type: 'engine',
    staffing: 4,
    seats: ['officer', 'driver', 'firefighter', 'firefighter'],
  },
  { unit: 'M-21', name: 'Medic 21', type: 'ambulance', staffing: 2, seats: ['driver', 'paramedic'] },
  { unit: 'T-21', name: 'Tender 21', type: 'tanker', staffing: 2, seats: ['driver', 'firefighter'] },
];
const UNIT_RECORD_IDS = [
  '3f6a9b10-52c4-4e8d-a7b2-0000000000e1',
  '3f6a9b10-52c4-4e8d-a7b2-0000000000e2',
  '3f6a9b10-52c4-4e8d-a7b2-0000000000e3',
];

// ── The rank ladder as 02-setup-03-positions left it, for the IT step's picker ──

const STAMP = '2026-12-01T15:00:00Z';
const LADDER: [string, string][] = [
  ['fire_chief', 'Chief'],
  ['deputy_chief', 'Deputy Chief'],
  ['assistant_chief', 'Assistant Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['engineer', 'Driver Operator'],
  ['firefighter_ii', 'Firefighter II'],
  ['firefighter', 'Firefighter'],
  ['emt', 'EMT'],
];
const RANKS = LADDER.map(([code, name], n) => ({
  id: `5b0c7e1a-3d42-4f6e-9a1b-00000000001${n}`,
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: n,
  is_active: true,
  eligible_positions: null,
  default_permission_count: 0,
  is_built_in: code !== 'firefighter_ii',
  created_at: STAMP,
  updated_at: STAMP,
}));

interface Saved {
  body: Record<string, unknown>;
  session: string | undefined;
  csrf: string | undefined;
}

interface State {
  arrived: boolean;
  stations: Saved[];
  apparatus: Saved[];
  unexpected: string[];
}

const state: State = { arrived: false, stations: [], apparatus: [], unexpected: [] };

function saved(request: Request): Saved {
  const headers = request.headers();
  return {
    body: request.postDataJSON() as Record<string, unknown>,
    session: headers['x-session-id'],
    csrf: headers['x-csrf-token'],
  };
}

function onboarding(route: Route, request: Request) {
  const endpoint = new URL(request.url()).pathname.replace('/api/v1/onboarding/', '');
  switch (`${request.method()} ${endpoint}`) {
    case 'GET status':
      return json(route, {
        needs_onboarding: true,
        is_completed: false,
        current_step: 5,
        total_steps: 12,
        steps_completed: { admin_user: { completed: true } },
        organization_name: DEPARTMENT,
      });
    case 'POST session/stations': {
      const sent = saved(request);
      state.stations.push(sent);
      const rows = (sent.body.stations ?? []) as unknown[];
      return json(route, {
        success: true,
        message: `Saved ${rows.length} station(s)`,
        step: 'stations',
        record_ids: rows.length ? [STATION_RECORD_ID] : [],
      });
    }
    case 'POST session/apparatus': {
      const sent = saved(request);
      state.apparatus.push(sent);
      const rows = (sent.body.apparatus ?? []) as unknown[];
      return json(route, {
        success: true,
        message: `Saved ${rows.length} apparatus`,
        step: 'apparatus',
        record_ids: UNIT_RECORD_IDS.slice(0, rows.length),
      });
    }
    default:
      if (state.arrived) state.unexpected.push(`${request.method()} ${endpoint}`);
      return json(route, { detail: `Not in this guide: ${endpoint}` }, 404);
  }
}

async function mockSetup(page: Page) {
  // The E2E fixtures first, for everything the signed-in layout reads in
  // passing; the routes below are registered later, so they win where they
  // overlap.
  await mockApi(page);
  await page.route('**/api/v1/onboarding/**', (route) => onboarding(route, route.request()));
  // Read by the IT & Backup Contacts step the capture ends on.
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, RANKS));
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      id: OWNER.id,
      organization_id: ORG_ID,
      username: OWNER.username,
      email: OWNER.email,
      first_name: OWNER.first,
      last_name: OWNER.last,
      membership_type: 'active',
      rank: null,
      permissions: ['*'],
    })
  );
}

/** The plain round logo 02-setup-01-organization uploaded, as the data URL the draft keeps. */
async function drawLogo(page: Page): Promise<string> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#991b1b';
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 100, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 64px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('OFD', 128, 132);
    return canvas.toDataURL('image/png');
  });
  if (!url) throw new Error('could not draw the logo');
  return url;
}

interface Draft {
  stations?: { name: string; recordId?: string }[];
  apparatus?: { unitNumber: string; positions: string[]; recordId?: string }[];
}

/** The wizard's persisted draft, as the page last wrote it. */
async function draft(page: Page): Promise<Draft> {
  const raw = await page.evaluate(() => localStorage.getItem('onboarding-storage'));
  return raw ? (JSON.parse(raw) as { state: Draft }).state : {};
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 02-setup-04-stations', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await mockSetup(page);

  // Off camera: leave the draft and the session as steps 1 to 5 would have.
  await page.goto('/privacy');
  const logo = await drawLogo(page);
  await page.evaluate(
    ({ department, logoData, owner, modules, session, csrf }) => {
      localStorage.setItem('has_session', '1');
      localStorage.setItem(
        'onboarding-storage',
        JSON.stringify({
          state: {
            departmentName: department,
            organizationType: 'fire_department',
            logoData,
            systemOwnerFirstName: owner.first,
            systemOwnerLastName: owner.last,
            systemOwnerEmail: owner.email,
            stations: [],
            apparatus: [],
            positionsConfig: null,
            reconciledSeededSlugs: [],
            selectedModules: modules,
            moduleStatuses: Object.fromEntries(modules.map((id) => [id, 'enabled'])),
          },
          version: 0,
        })
      );
      sessionStorage.setItem('onboarding_session_id', session);
      sessionStorage.setItem('onboarding_csrf_token', csrf);
    },
    { department: DEPARTMENT, logoData: logo, owner: OWNER, modules: ENABLED_MODULES, session: SESSION, csrf: CSRF }
  );
  // A protected page loads the signed-in account; then on to the step.
  const me = page.waitForResponse('**/api/v1/auth/me');
  await page.goto('/setup-resume');
  await me;
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  state.arrived = true;
  await page.evaluate(() => {
    window.history.pushState(null, '', '/onboarding/stations');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Your Stations' }).waitFor();
  await settle(page);
  await page.waitForTimeout(800);

  const retype = async (input: Locator, text: string) => {
    await tap(page, input);
    await input.press('ControlOrMeta+a');
    await input.pressSequentially(text, { delay: 55 });
  };
  const continueButton = main.getByRole('button', { name: 'Continue', exact: true });
  const unitCard = (n: number) => main.locator('div.card.p-5').nth(n);
  const seatChips = (card: Locator) => card.getByRole('button', { name: /^Remove .+ \(seat \d+\)$/ });
  const addSeats = async (card: Locator, seats: string[]) => {
    for (const seat of seats) {
      await tap(page, card.getByRole('button', { name: `+ ${seat === 'emt' ? 'EMT' : seat}`, exact: true }));
      await page.waitForTimeout(250);
    }
  };
  const fillUnit = async (card: Locator, unit: Unit) => {
    await retype(card.getByLabel(/^Unit Number/), unit.unit);
    await page.waitForTimeout(300);
    await retype(card.getByLabel('Name', { exact: true }), unit.name);
    await page.waitForTimeout(300);
    if (unit.type !== 'engine') await choose(page, card.getByLabel('Type', { exact: true }), unit.type);
    await retype(card.getByLabel('Min. Staffing'), String(unit.staffing));
    await expect(card.getByLabel('Min. Staffing')).toHaveValue(String(unit.staffing));
  };

  await recordShots(page, '02-setup-04-stations', async (shot) => {
    await shot('intro', async () => {
      await expect(main.getByText('Step 6 of 12: Stations')).toBeAttached();
      await expect(
        main.getByText('This step is optional. You can skip it — every required step is done.')
      ).toBeAttached();
      await page.waitForTimeout(1500);
      await centre(
        page,
        main.getByText('We already created headquarters from your department address', { exact: false })
      );
    });

    await shot('hq', async () => {
      const hq = main.getByText('is already set up as Station 1.', { exact: false });
      await expect(hq).toBeVisible();
      await expect(main.locator('div.card').filter({ hasText: 'is already set up as Station 1.' })).toContainText(
        DEPARTMENT
      );
      await centre(page, hq);
    });

    await shot('single', async () => {
      await centre(page, main.getByText('No additional stations yet. Single-station departments can skip this step.'));
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('button', { name: 'Skip — one station only' }));
    });

    await shot('add', async () => {
      await tap(page, main.getByRole('button', { name: 'Add a Station' }));
      await expect(main.getByRole('heading', { name: 'Station 2', exact: true })).toBeVisible();
      for (const label of ['Street Address', 'City', 'ZIP Code']) {
        await expect(main.getByLabel(label, { exact: true })).toHaveValue('');
      }
      await expect(main.getByLabel(/^Station Name/)).toHaveValue('');
      await centre(page, main.getByLabel('Street Address', { exact: true }));
    });

    await shot('station-details', async () => {
      await retype(main.getByLabel(/^Station Name/), STATION_2.name);
      await page.waitForTimeout(400);
      await retype(main.getByLabel('Station Number', { exact: true }), STATION_2.number);
      await page.waitForTimeout(400);
      await retype(main.getByLabel('Street Address', { exact: true }), STATION_2.address);
      await retype(main.getByLabel('City', { exact: true }), STATION_2.city);
      await retype(main.getByLabel('State', { exact: true }), STATION_2.state);
      await retype(main.getByLabel('ZIP Code', { exact: true }), STATION_2.zip);
      await retype(main.getByLabel('Phone', { exact: true }), STATION_2.phone);
      await expect(main.getByLabel('Email', { exact: true })).toHaveValue('');
      // Drafted as typed, before any save.
      await expect.poll(async () => (await draft(page)).stations?.[0]?.name).toBe(STATION_2.name);
      expect(state.stations).toHaveLength(0);
    });

    await shot('stations-save', async () => {
      await centre(page, continueButton);
      await page.waitForTimeout(8000);
      await tap(page, continueButton);
      await expect(page.getByText('1 station added')).toBeVisible();
      await page.waitForURL('**/onboarding/apparatus');
      await main.getByRole('heading', { name: 'Your Apparatus' }).waitFor();

      expect(state.stations).toHaveLength(1);
      expect(state.stations[0]?.session).toBe(SESSION);
      expect(state.stations[0]?.csrf).toBe(CSRF);
      // Blank fields are left out, and the new row has no record id yet.
      expect(state.stations[0]?.body).toEqual({
        stations: [
          {
            name: STATION_2.name,
            station_number: STATION_2.number,
            address: STATION_2.address,
            city: STATION_2.city,
            state: STATION_2.state,
            zip_code: STATION_2.zip,
            phone: STATION_2.phone,
          },
        ],
      });
    });

    await shot('apparatus', async () => {
      await expect(main.getByText('Step 7 of 12: Apparatus')).toBeAttached();
      await centre(
        page,
        main.getByText('Shift scheduling uses the minimum staffing and riding positions', { exact: false })
      );
      await page.waitForTimeout(1500);
      await expect(main.getByText('No apparatus yet. You can add these later from the Apparatus page.')).toBeVisible();
      await centre(page, main.getByRole('button', { name: 'Skip for now' }));
    });

    await shot('engine', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Apparatus', exact: true }));
      const card = unitCard(0);
      await expect(card.getByRole('heading', { name: 'New Apparatus' })).toBeVisible();
      await expect(card.getByLabel('Type', { exact: true })).toHaveValue('engine');
      await expect(card.getByLabel('Min. Staffing')).toHaveValue('1');
      await fillUnit(card, UNITS[0] as Unit);
      await expect(card.getByRole('heading', { name: 'E-11' })).toBeVisible();
    });

    await shot('seats', async () => {
      const card = unitCard(0);
      await centre(page, card.getByText('Riding Positions'));
      await addSeats(card, ['officer', 'driver', 'firefighter', 'firefighter', 'firefighter']);
      await expect(seatChips(card)).toHaveCount(5);
      await page.waitForTimeout(800);
      await tap(page, card.getByRole('button', { name: 'Remove firefighter (seat 5)' }));
      await expect(seatChips(card)).toHaveCount(4);
      await expect(card.getByRole('button', { name: 'Remove firefighter (seat 3)' })).toBeVisible();
      await expect(card.getByRole('button', { name: 'Remove firefighter (seat 4)' })).toBeVisible();
      await expect
        .poll(async () => (await draft(page)).apparatus?.[0])
        .toMatchObject({ unitNumber: 'E-11', positions: UNITS[0]?.seats });
    });

    await shot('ranks-link', async () => {
      const card = unitCard(0);
      await centre(page, card.getByRole('button', { name: 'Remove driver (seat 2)' }));
      await page.waitForTimeout(3000);
      await centre(page, card.getByLabel('Min. Staffing'));
    });

    await shot('medic', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Another Apparatus' }));
      const card = unitCard(1);
      await expect(card.getByRole('heading', { name: 'New Apparatus' })).toBeVisible();
      await fillUnit(card, UNITS[1] as Unit);
      await addSeats(card, UNITS[1]?.seats ?? []);
      await expect(seatChips(card)).toHaveCount(2);
      await centre(page, card.getByRole('button', { name: 'Remove paramedic (seat 2)' }));
    });

    await shot('tender', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Another Apparatus' }));
      const card = unitCard(2);
      await fillUnit(card, UNITS[2] as Unit);
      await addSeats(card, UNITS[2]?.seats ?? []);
      await expect(seatChips(card)).toHaveCount(2);
      await expect(card.getByText(/station/i)).toHaveCount(0);
      await centre(page, card);
    });

    await shot('lapse', async () => {
      expect(state.apparatus).toHaveLength(0);
      // The saved station's id is on its draft row, ready to be sent back.
      const stations = (await draft(page)).stations ?? [];
      expect(stations).toHaveLength(1);
      expect(stations[0]).toMatchObject({ name: STATION_2.name, recordId: STATION_RECORD_ID });
      await centre(page, page.getByText('Settings saved after each step'));
      await page.waitForTimeout(2000);
      await centre(page, continueButton);
    });

    await shot('continue', async () => {
      await tap(page, continueButton);
      await expect(page.getByText('3 apparatus added')).toBeVisible();
      await page.waitForURL('**/onboarding/it-team');
      await page.getByRole('heading', { name: 'IT & Backup Contacts' }).waitFor();

      expect(state.apparatus).toHaveLength(1);
      expect(state.apparatus[0]?.session).toBe(SESSION);
      expect(state.apparatus[0]?.csrf).toBe(CSRF);
      expect(state.apparatus[0]?.body).toEqual({
        apparatus: UNITS.map((u) => ({
          unit_number: u.unit,
          name: u.name,
          apparatus_type: u.type,
          min_staffing: u.staffing,
          positions: u.seats,
        })),
      });
      expect(((await draft(page)).apparatus ?? []).map((a) => a.recordId)).toEqual(UNIT_RECORD_IDS);
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
});
