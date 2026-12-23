import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8HD — "Nesting Rooms Inside Rooms", on a phone, as a facilities
 * manager (facilities.create and facilities.edit).
 *
 * Station 1's page, its Rooms section: Apparatus Bay, Training Room with an
 * Equipment Closet indented under it ("1 sub-room"), and Volunteer Office.
 * The Volunteer Office row's plus button (title "Add a room inside this one")
 * opens Add Room with Located Inside already on Volunteer Office; the room is
 * named Quartermaster's Storage, typed Storage, and Save Room is asserted to
 * POST /facilities/rooms with parent_room_id set to the volunteer office and
 * nothing else beyond the form's required fields. The tree reloads with it
 * under the office, which now reads "1 sub-room".
 *
 * Then the event form's Location picker lists the room's location by its full
 * path, "Quartermaster's Storage — Volunteer Office — Station 1": the name
 * FacilitiesService._room_location_name gives it (innermost first, joined by
 * an em dash with spaces, the facility last). The department has a second
 * station, because with every room in one facility the event picker lists
 * a room by its own name only (formatLocationLabel's hasSingleFacility); the
 * confirmation under the picker shows the full name either way.
 *
 * The touch screen matters: the row's add, edit and delete buttons are hidden
 * until hover only for a fine pointer. Every name and address is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const FACILITY_ID = 'fac-st1';
const OFFICE_ID = 'room-vol-office';
const NEW_ROOM_ID = 'room-qm-storage';
const SEP = ' — ';

type RoomRow = {
  id: string;
  name: string;
  type: string;
  parent?: string | undefined;
  floor?: number;
  capacity?: number;
};

const ROOMS: RoomRow[] = [
  { id: 'room-bay', name: 'Apparatus Bay', type: 'apparatus_bay', floor: 1 },
  { id: 'room-training', name: 'Training Room', type: 'training_room', floor: 1, capacity: 40 },
  { id: 'room-closet', name: 'Equipment Closet', type: 'storage', parent: 'room-training', floor: 1 },
  { id: OFFICE_ID, name: 'Volunteer Office', type: 'office', floor: 2 },
];

const state = {
  rooms: [...ROOMS],
  roomQueries: [] as Record<string, string>[],
  created: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** FacilityRoomResponse, camel-cased as schemas/facilities.py serializes it. */
function roomResponse(row: RoomRow, stamp: string) {
  return {
    id: row.id,
    organizationId: ORG,
    facilityId: FACILITY_ID,
    parentRoomId: row.parent ?? null,
    name: row.name,
    roomNumber: null,
    floor: row.floor ?? null,
    roomType: row.type,
    zoneClassification: 'unclassified',
    squareFootage: null,
    capacity: row.capacity ?? null,
    description: null,
    equipment: null,
    sortOrder: 0,
    isActive: true,
    createdBy: 'e2e-user-id',
    updatedBy: null,
    displayCode: 'DEMO0000',
    createdAt: stamp,
    updatedAt: stamp,
  };
}

/** The room's location name, as _room_location_name builds it. */
function pathName(row: RoomRow, facility: string, rooms: RoomRow[]): string {
  const parts = [row.name];
  let parent = row.parent;
  while (parent) {
    const up = rooms.find((r) => r.id === parent);
    if (!up) break;
    parts.push(up.name);
    parent = up.parent;
  }
  parts.push(facility);
  return parts.join(SEP);
}

const STATIONS = {
  [FACILITY_ID]: { name: 'Station 1', address: '100 Example Street' },
  'fac-st2': { name: 'Station 2', address: '220 Sample Road' },
} as const;

const STATION_2_ROOMS: RoomRow[] = [
  { id: 'room-st2-bay', name: 'Apparatus Bay', type: 'apparatus_bay', floor: 1 },
  { id: 'room-st2-storage', name: 'Storage Room', type: 'storage', floor: 1 },
];

/** LocationResponse for a room's linked location (_sync_room_location). */
function locationFor(row: RoomRow, facilityId: keyof typeof STATIONS, rooms: RoomRow[], stamp: string) {
  const station = STATIONS[facilityId];
  return {
    id: `loc-${row.id}`,
    organization_id: ORG,
    name: pathName(row, station.name, rooms),
    description: null,
    address: station.address,
    city: 'Oakville',
    state: 'IL',
    zip: '60000',
    latitude: null,
    longitude: null,
    building: station.name,
    floor: row.floor != null ? String(row.floor) : null,
    room_number: null,
    capacity: row.capacity ?? null,
    facility_id: facilityId,
    is_active: true,
    facility_room_id: row.id,
    display_code: 'DEMO0000',
    nfc_badge_check_in_enabled: false,
    created_by: null,
    created_at: stamp,
    updated_at: stamp,
  };
}

async function mock(page: Page, stamp: string) {
  // Registered first, so consulted last: a GET under these prefixes that no
  // route below answered would otherwise reach the signIn fixtures.
  await page.route(
    (url) =>
      url.pathname.startsWith('/api/v1/facilities') ||
      url.pathname.startsWith('/api/v1/locations') ||
      url.pathname.startsWith('/api/v1/events'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      else state.writes.push(`${req.method()} ${new URL(req.url()).pathname} (unmocked)`);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'facilities'], module_settings: {} })
  );
  // The event form's member list (organizers), read whole.
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, [])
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

  // Facilities: the station, its lookups and its rooms.
  await page.route(
    (url) => url.pathname === `/api/v1/facilities/${FACILITY_ID}`,
    (route) =>
      json(route, {
        id: FACILITY_ID,
        organizationId: ORG,
        name: 'Station 1',
        facilityNumber: 'ST-1',
        addressLine1: STATIONS[FACILITY_ID].address,
        city: 'Oakville',
        state: 'IL',
        zipCode: '60000',
        isArchived: false,
        createdAt: stamp,
        updatedAt: stamp,
      })
  );
  await page.route('**/api/v1/facilities/types**', (route) => json(route, []));
  await page.route('**/api/v1/facilities/statuses**', (route) => json(route, []));
  await page.route('**/api/v1/facilities/maintenance-types**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/facilities/rooms',
    async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        state.roomQueries.push(Object.fromEntries(new URL(req.url()).searchParams));
        return json(
          route,
          state.rooms.map((r) => roomResponse(r, stamp))
        );
      }
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.created.push(body);
        const row: RoomRow = {
          id: NEW_ROOM_ID,
          name: String(body.name),
          type: String(body.room_type),
          parent: typeof body.parent_room_id === 'string' ? body.parent_room_id : undefined,
          floor: 2,
        };
        state.rooms.push(row);
        return json(route, roomResponse(row, stamp), 201);
      }
      return route.fallback();
    }
  );

  // Every room's linked location, the new one once it exists.
  await page.route(
    (url) => url.pathname === '/api/v1/locations',
    (route) =>
      json(route, [
        ...state.rooms.map((r) => locationFor(r, FACILITY_ID, state.rooms, stamp)),
        ...STATION_2_ROOMS.map((r) => locationFor(r, 'fac-st2', STATION_2_ROOMS, stamp)),
      ])
  );

  // The Create Event form's own reads.
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      if (req.method() !== 'GET') return route.fallback();
      if (path === '') return json(route, []);
      if (path === 'templates') return json(route, []);
      if (path === 'missed-mandatory') return json(route, []);
      if (path === 'visible-event-types') {
        return json(route, {
          visible_event_types: ['business_meeting', 'public_education', 'training', 'social', 'fundraiser', 'other'],
          custom_event_categories: [],
          visible_custom_categories: [],
          membership_types: [{ value: 'active', label: 'Active' }],
        });
      }
      return route.fallback();
    }
  );
  await page.route('**/api/v1/event-requests/outreach-roles', (route) =>
    json(route, { roles: [], staffable_event_types: ['public_education'] })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, hasTouch: true });

test('capture 8hd-rooms-inside-rooms', async ({ page }) => {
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
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const stamp = zoned(zoneDay(-120), 9, 0).toISOString();
  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, {
    permissions: [
      'facilities.view',
      'facilities.create',
      'facilities.edit',
      'events.view',
      'events.create',
      'events.manage',
      'locations.view',
    ],
  });
  await mock(page, stamp);
  await page.goto(`/facilities/${FACILITY_ID}`);

  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'Facility sections' });
  const roomsTab = sections.getByRole('button', { name: 'Rooms', exact: true });
  await roomsTab.waitFor();
  await settle(page);

  const roomName = (name: string) => page.locator('p', { hasText: new RegExp(`^${name}$`) });
  const roomRow = (name: string) => main.locator('.group', { has: roomName(name) });
  const addInside = main.getByRole('button', { name: 'Add a room inside Volunteer Office', exact: true });
  const located = main.getByRole('combobox', { name: 'Located Inside' });

  await recordShots(page, '8hd-rooms-inside-rooms', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Station 1' }).first()).toBeVisible();
      await page.waitForTimeout(900);
      await centre(page, roomsTab);
      await tap(page, roomsTab);
      await expect(roomsTab).toHaveAttribute('aria-current', 'true');
      await expect(main.getByRole('heading', { name: 'Rooms (4)' })).toBeVisible();
    });

    await shot('tree', async () => {
      await centre(page, main.getByRole('heading', { name: 'Rooms (4)' }));
      await page.waitForTimeout(500);
      await expect(roomRow('Training Room')).toContainText('1 sub-room');
      await centre(page, roomRow('Equipment Closet'));
      await page.waitForTimeout(800);
    });

    await shot('add', async () => {
      await centre(page, roomRow('Volunteer Office'));
      // On a touch screen the row's buttons are shown, not hidden until hover.
      await expect(addInside).toHaveCSS('opacity', '1');
      await expect(addInside).toHaveAttribute('title', 'Add a room inside this one');
      await page.waitForTimeout(500);
      await tap(page, addInside);
      await expect(main.getByRole('heading', { name: 'Add Room', exact: true })).toBeVisible();
      await expect(located).toHaveValue(OFFICE_ID);
    });

    await shot('form', async () => {
      await centre(page, main.getByRole('heading', { name: 'Add Room', exact: true }));
      await expect(located.locator('option:checked')).toHaveText('Volunteer Office');
      await page.waitForTimeout(1200);
      const name = main.getByRole('textbox', { name: /^Name/ });
      await tap(page, name);
      await name.pressSequentially("Quartermaster's Storage", { delay: 60 });
      await choose(page, main.getByRole('combobox', { name: 'Type' }), 'storage');
      const save = main.getByRole('button', { name: 'Save Room', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.created.length).toBe(1);
      expect(state.created[0]).toEqual({
        facility_id: FACILITY_ID,
        name: "Quartermaster's Storage",
        room_type: 'storage',
        zone_classification: 'unclassified',
        parent_room_id: OFFICE_ID,
      });
      await expect(main.getByRole('heading', { name: 'Rooms (5)' })).toBeVisible();
    });

    await shot('saved', async () => {
      await expect(roomRow('Volunteer Office')).toContainText('1 sub-room');
      await centre(page, roomRow("Quartermaster's Storage"));
      await page.waitForTimeout(1000);
    });

    const picker = main.locator('#location-select');
    await shot('event', async () => {
      await offCamera(async () => {
        await page.goto('/events/admin?tab=create');
        await picker.waitFor();
        await settle(page);
        // Opened at the Location section, not scrolled down to it on camera.
        await picker.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(300);
      });
      const full = `Quartermaster's Storage${SEP}Volunteer Office${SEP}Station 1`;
      await expect(picker.locator(`option[value="loc-${NEW_ROOM_ID}"]`)).toHaveText(
        `${full}${SEP}100 Example Street, Oakville`
      );
      await page.waitForTimeout(800);
      await choose(page, picker, `loc-${NEW_ROOM_ID}`);
      const card = main.locator('p.font-semibold', { hasText: full });
      await expect(card).toHaveText(full);
      await centre(page, card);
      await page.waitForTimeout(600);
    });

    await shot('why', async () => {
      await expect(main.getByText('Building: Station 1', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });

  expect(state.roomQueries.every((q) => q.facility_id === FACILITY_ID && q.limit === '500')).toBe(true);
  expect(state.created).toHaveLength(1);
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
