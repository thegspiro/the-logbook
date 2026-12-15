import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AP — "Build a Check Template in One List".
 *
 * The script's opening beat shows the old builder, which no build has any
 * more; per the production note the short starts on the current canvas.
 *
 * On a portrait tablet, as an officer holding inventory.check_manage. Not a
 * phone, because the narrated behaviour is the laptop layout's: the per-location
 * composer (type and press Enter, or paste a list and confirm a preview) and
 * the "Before publishing" list only render from 640px up
 * (`useMediaQuery('(min-width: 640px)')` in EquipmentCheckTemplateBuilder).
 * Below that, items are added through a separate sheet with no preview, and a
 * blocker badge jumps straight to the first problem instead of listing them.
 * At 820px the canvas is narrower than the 1440px the side rail needs, so the
 * list is opened from the action bar's Review button, as it is on any tablet.
 *
 * One draft checklist, Engine 7 Morning Check, served from a small in-memory
 * server that answers the builder's writes the way the backend does — any
 * change to a published checklist's contents takes it back to draft. Typed
 * and pasted items (`POST /compartments/{id}/items/bulk`), the minimum typed
 * after a blocker jump (`PUT /items/{id}`) and both publishes
 * (`PUT /templates/{id}` with `is_active: true`) are asserted. Between the
 * blocker shot and the edit-published shot, the second blocker is fixed and
 * the checklist published with the recording paused. Every name is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const TEMPLATE_ID = 'tpl-e7-morning';
const STAMP = '2026-11-20T14:00:00Z';
const PASTED = ['Trauma kit', 'BVM, adult', 'Tourniquets', 'Burn sheets'];

interface Item {
  id: string;
  compartmentId: string;
  name: string;
  sortOrder: number;
  checkType: string;
  isRequired: boolean;
  expectedQuantity?: number;
  requiredQuantity?: number;
  minLevel?: number;
  levelUnit?: string;
  hasExpiration: boolean;
  expirationWarningDays: number;
}

interface Compartment {
  id: string;
  templateId: string;
  name: string;
  sortOrder: number;
  isHeader: boolean;
  containerType: string;
  isSealed: boolean;
  isInline: boolean;
  items: Item[];
}

let nextId = 1;

const item = (compartmentId: string, name: string, checkType: string, extra: Partial<Item> = {}): Item => ({
  id: `item-${nextId++}`,
  compartmentId,
  name,
  sortOrder: 0,
  checkType,
  isRequired: true,
  hasExpiration: false,
  expirationWarningDays: 30,
  ...extra,
});

const location = (id: string, name: string, sortOrder: number, items: Item[] = [], isHeader = false): Compartment => ({
  id,
  templateId: TEMPLATE_ID,
  name,
  sortOrder,
  isHeader,
  containerType: 'compartment',
  isSealed: false,
  isInline: false,
  items: items.map((i, n) => ({ ...i, sortOrder: n })),
});

// In the order the crew walks the rig: the cab, down the driver's side, the
// rear, and back up the officer's side.
const compartments: Compartment[] = [
  location('c-cab', 'Cab', 0, [
    item('c-cab', 'Portable radios', 'count', { expectedQuantity: 4, requiredQuantity: 4 }),
    item('c-cab', 'Thermal imaging camera', 'function'),
    item('c-cab', 'SCBA cylinders, seats', 'level', { minLevel: 4500, levelUnit: 'psi' }),
  ]),
  location('c-hdr-driver', "Driver's side", 1, [], true),
  location('c-d1', 'D1 Forcible entry', 2, [
    item('c-d1', 'Flat-head axe', 'presence'),
    item('c-d1', 'Pike pole, 6 ft', 'presence'),
  ]),
  location('c-d2', 'D2 Rescue', 3, [
    item('c-d2', 'Rescue rope, 150 ft', 'count'),
    item('c-d2', 'Rope bag', 'presence'),
  ]),
  location('c-hdr-rear', 'Rear', 4, [], true),
  location('c-rear', 'Rear compartment', 5, [
    item('c-rear', 'Spare SCBA cylinders', 'level', { levelUnit: 'psi' }),
    item('c-rear', 'Wheel chocks', 'presence'),
  ]),
  location('c-hdr-officer', "Officer's side", 6, [], true),
  location('c-p1', 'P1 Medical', 7),
];

const template = {
  id: TEMPLATE_ID,
  organizationId: 'org-1',
  apparatusId: 'app-e7',
  apparatusType: 'engine',
  name: 'Engine 7 Morning Check',
  description: 'Walk-around at shift change, cab first.',
  checkTiming: 'start_of_shift',
  templateType: 'vehicle',
  assignedPositions: [] as string[],
  isActive: false,
  sortOrder: 0,
  contentRevision: 3,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const APPARATUS = [
  { id: 'app-e7', name: 'Engine 7', unit_number: 'Engine 7', apparatus_type: 'engine' },
  { id: 'app-l3', name: 'Ladder 3', unit_number: 'Ladder 3', apparatus_type: 'ladder' },
  { id: 'app-m12', name: 'Medic 12', unit_number: 'Medic 12', apparatus_type: 'ambulance' },
].map((a) => ({
  ...a,
  source: 'apparatus',
  positions: ['officer', 'driver', 'firefighter'].map((position) => ({
    position,
    required: true,
    allow_administrative_members: false,
  })),
  min_staffing: 3,
}));

const state = {
  bulkAdds: [] as Array<{ compartment: string; names: string[] }>,
  itemPuts: [] as Array<{ id: string; body: Record<string, unknown> }>,
  publishes: [] as Array<Record<string, unknown>>,
  writes: [] as string[],
  unhandled: [] as string[],
};

const fullTemplate = () => ({ ...template, compartments });

const findItem = (id: string) => compartments.flatMap((c) => c.items).find((i) => i.id === id);

/** As the backend does: editing a published checklist's contents makes it a draft. */
const contentsChanged = () => {
  template.isActive = false;
  template.contentRevision += 1;
};

function applyItemUpdate(target: Item, body: Record<string, unknown>) {
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  const set = <K extends keyof Item>(key: K, value: Item[K] | undefined) => {
    if (value === undefined) delete target[key];
    else target[key] = value;
  };
  if (typeof body.name === 'string') target.name = body.name;
  if (typeof body.check_type === 'string') target.checkType = body.check_type;
  if (typeof body.is_required === 'boolean') target.isRequired = body.is_required;
  if ('expected_quantity' in body) set('expectedQuantity', num(body.expected_quantity));
  if ('required_quantity' in body) set('requiredQuantity', num(body.required_quantity));
  if ('min_level' in body) set('minLevel', num(body.min_level));
  if ('level_unit' in body) set('levelUnit', typeof body.level_unit === 'string' ? body.level_unit : undefined);
}

async function mockBuilder(page: Page) {
  await page.route('**/api/v1/scheduling/apparatus-options**', (route) =>
    json(route, { options: APPARATUS, source: 'apparatus' })
  );
  await page.route('**/api/v1/equipment-checks/**', async (route) => {
    const req = route.request();
    const method = req.method();
    const path = new URL(req.url()).pathname.replace('/api/v1/equipment-checks', '');

    if (path === `/templates/${TEMPLATE_ID}`) {
      if (method === 'GET') return json(route, fullTemplate());
      if (method === 'PUT') {
        const body = req.postDataJSON() as Record<string, unknown>;
        if (body.is_active === true) state.publishes.push(body);
        if (typeof body.name === 'string') template.name = body.name;
        if (typeof body.is_active === 'boolean') template.isActive = body.is_active;
        return json(route, fullTemplate());
      }
    }

    const bulk = /^\/compartments\/([^/]+)\/items\/bulk$/.exec(path);
    if (bulk && method === 'POST') {
      const comp = compartments.find((c) => c.id === bulk[1]);
      const body = req.postDataJSON() as { items: Array<{ name: string; check_type?: string }> };
      if (comp) {
        const created = body.items.map((i) =>
          item(comp.id, i.name, i.check_type ?? 'function', { sortOrder: comp.items.length })
        );
        created.forEach((c, n) => (c.sortOrder = comp.items.length + n));
        comp.items.push(...created);
        state.bulkAdds.push({ compartment: comp.id, names: body.items.map((i) => i.name) });
        contentsChanged();
        return json(route, { items: created, createdCount: created.length, replayed: false });
      }
    }

    const itemPut = /^\/items\/([^/]+)$/.exec(path);
    if (itemPut && method === 'PUT') {
      const target = findItem(itemPut[1] ?? '');
      const body = req.postDataJSON() as Record<string, unknown>;
      if (target) {
        state.itemPuts.push({ id: target.id, body });
        applyItemUpdate(target, body);
        contentsChanged();
        return json(route, target);
      }
    }

    const compPut = /^\/compartments\/([^/]+)$/.exec(path);
    if (compPut && method === 'PUT') {
      const comp = compartments.find((c) => c.id === compPut[1]);
      if (comp) return json(route, comp);
    }

    if (path === `/templates/${TEMPLATE_ID}/changelog` && method === 'GET') return json(route, []);

    state.unhandled.push(`${method} ${path}`);
    return json(route, { detail: 'Not mocked' }, 404);
  });
  // Registered last, so it sees every API request first and hands it on.
  await page.route('**/api/v1/**', (route) => {
    const req = route.request();
    if (req.method() !== 'GET') state.writes.push(`${req.method()} ${new URL(req.url()).pathname}`);
    return route.fallback();
  });
}

test.use({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ap-check-template', async ({ page }) => {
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
  await signIn(page, { permissions: [...TEST_USER.permissions, 'inventory.view', 'inventory.check_manage'] });
  await mockBuilder(page);
  await page.goto(`/inventory/admin/checklists/templates/${TEMPLATE_ID}`);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const nameField = page.getByRole('textbox', { name: 'Template name' });
  await expect(nameField).toHaveValue('Engine 7 Morning Check');
  // A long checklist is read with some locations shut; this one is where the
  // blocker jump has to open it again.
  await page.getByRole('button', { name: 'Collapse Rear compartment' }).click();
  // The side navigation's rail gives the checklist the width of the screen,
  // so each row's name, answer type and threshold sit together.
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await page.evaluate(() => window.scrollTo({ top: 0 }));
  await settle(page);

  const composer = (locationName: string) => page.getByRole('textbox', { name: `Add items to ${locationName}` });
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  const sheet = page.getByRole('dialog', { name: 'Before publishing' });
  const banner = page.getByRole('status').filter({ hasText: "Crews can't see this checklist right now." });
  const publishNow = page.getByRole('button', { name: 'Publish now' });
  const status = page.getByLabel('Template status');
  const itemNames = page.getByRole('textbox', { name: 'Item name' });
  const minLevel = page.getByRole('spinbutton', { name: 'Minimum level for Spare SCBA cylinders' });

  await recordShots(page, '8ap-check-template', async (shot) => {
    await shot('canvas', async () => {
      await page.waitForTimeout(1500);
      await seen(itemNames).waitFor();
      await centre(page, seen(page.getByRole('group', { name: 'Check type for Portable radios' })));
      await page.waitForTimeout(1500);
      await centre(page, seen(page.getByRole('group', { name: 'Check type for Rescue rope, 150 ft' })));
    });

    await shot('enter', async () => {
      const box = composer('D1 Forcible entry');
      await centre(page, box);
      await tap(page, box);
      await box.pressSequentially('Halligan bar', { delay: 70 });
      await page.waitForTimeout(300);
      await box.press('Enter');
      await expect
        .poll(() => itemNames.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value)))
        .toContain('Halligan bar');
      await expect.poll(() => state.bulkAdds).toEqual([{ compartment: 'c-d1', names: ['Halligan bar'] }]);
      await expect(box).toHaveValue('');
      await page.waitForTimeout(600);
    });

    await shot('paste', async () => {
      const box = composer('P1 Medical');
      await centre(page, box);
      await tap(page, box);
      await page.keyboard.insertText(PASTED.join('\n'));
      const preview = seen(page.getByText(`${PASTED.length} items ready to add`));
      await preview.waitFor();
      await centre(page, preview);
      await page.waitForTimeout(1800);
      await tap(page, page.getByRole('button', { name: 'Add all' }));
      await expect
        .poll(() => state.bulkAdds)
        .toEqual([
          { compartment: 'c-d1', names: ['Halligan bar'] },
          { compartment: 'c-p1', names: PASTED },
        ]);
      await seen(page.getByText(`Added ${PASTED.length} items`)).waitFor();
      await page.waitForTimeout(600);
    });

    await shot(
      'blockers',
      async () => {
        await expect(publish).toBeDisabled();
        await tap(page, seen(page.getByRole('button', { name: 'Review', exact: true })));
        await sheet.waitFor();
        await expect(sheet.getByRole('heading', { name: '2 things to fix' })).toBeVisible();
        await page.waitForTimeout(1800);
        await tap(page, sheet.getByRole('button', { name: /Spare SCBA cylinders needs a minimum/ }));
        await sheet.waitFor({ state: 'hidden' });
        await expect(minLevel).toBeFocused();
        await page.waitForTimeout(900);
        await minLevel.pressSequentially('4500', { delay: 120 });
        await expect
          .poll(() => state.itemPuts.find((p) => findItem(p.id)?.name === 'Spare SCBA cylinders')?.body)
          .toEqual({ min_level: 4500 });
        await page.waitForTimeout(500);
      },
      async () => {
        // The other blocker fixed and the checklist published, with the
        // recording paused: the next shot opens on it already live.
        const par = page.getByRole('spinbutton', { name: 'Par quantity for Rescue rope, 150 ft' });
        await par.fill('2');
        await expect(publish).toBeEnabled();
        await publish.click();
        await expect.poll(() => state.publishes).toEqual([{ is_active: true }]);
        await expect(status).toHaveText('Published');
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await settle(page);
      }
    );

    await shot('live', async () => {
      await page.waitForTimeout(900);
      const box = composer('D1 Forcible entry');
      await centre(page, box);
      await tap(page, box);
      await box.pressSequentially('Hydrant wrench', { delay: 70 });
      await box.press('Enter');
      await expect
        .poll(() => state.bulkAdds[state.bulkAdds.length - 1])
        .toEqual({ compartment: 'c-d1', names: ['Hydrant wrench'] });
      await banner.waitFor();
      await expect(status).toHaveText('Draft');
      await centre(page, banner);
      await page.waitForTimeout(600);
    });

    await shot('leave', async () => {
      await tap(page, page.getByRole('button', { name: 'Back to templates' }));
      const ask = page.getByRole('dialog').filter({ hasText: 'Leave this checklist unpublished?' });
      await ask.waitFor();
      await page.waitForTimeout(2200);
      await tap(page, ask.getByRole('button', { name: 'Stay here' }));
      await ask.waitFor({ state: 'hidden' });
      await expect(page).toHaveURL(new RegExp(`/templates/${TEMPLATE_ID}$`));
    });

    await shot('used-on', async () => {
      await tap(page, seen(page.getByRole('button', { name: 'Checks', exact: true })));
      await sheet.waitFor();
      const usedOn = sheet.getByText('Used on Engine 7');
      await expect(usedOn).toBeVisible();
      await page.waitForTimeout(2200);
      await tap(page, sheet.getByRole('button', { name: 'Close checks' }));
      await sheet.waitFor({ state: 'hidden' });
      await centre(page, publishNow);
      await tap(page, publishNow);
      await expect.poll(() => state.publishes).toEqual([{ is_active: true }, { is_active: true }]);
      await banner.waitFor({ state: 'hidden' });
      await expect(status).toHaveText('Published');
      await page.waitForTimeout(800);
    });
  });

  expect(state.unhandled).toEqual([]);
  // Every write the builder made is one of the builder's own.
  for (const write of state.writes) {
    expect(write).toMatch(
      /^(POST \/api\/v1\/equipment-checks\/compartments\/c-[a-z0-9]+\/items\/bulk|PUT \/api\/v1\/equipment-checks\/(templates\/tpl-e7-morning|compartments\/c-[a-z0-9-]+|items\/item-\d+))$/
    );
  }
});
