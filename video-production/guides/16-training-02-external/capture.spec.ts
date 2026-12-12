import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../15-skills-01-sheet/skills';

/**
 * Training Officer Part 2, Chapter 4 — "External Training", on a landscape
 * tablet.
 *
 * Training Admin › Settings & Data › Integrations holds two connected
 * providers. The officer presses Sync Now on Target Solutions (the request is
 * asserted to be an incremental sync), opens Vector Solutions' Mappings, and
 * on Users matches the outside user Casey Holloway to the member (the PATCH is
 * asserted to carry that member's id; the mock then credits Casey's waiting
 * records, as the endpoint does). On the Import Queue they press Import
 * matching pending records for Vector Solutions (the POST is asserted to go to
 * that provider), and only the unmatched user's record is left waiting. Every
 * name, number and address is invented; the API hosts are example.com ones and
 * nothing on screen reads them.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-demo';
const VS = 'prov-vector';
const TS = 'prov-target';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const dayOnly = (n: number) => daysAgo(n).slice(0, 10);

function provider(id: string, lastSync: string, extra: Record<string, unknown>) {
  return {
    id,
    last_sync_at: lastSync,
    organization_id: ORG,
    auth_type: 'api_key',
    active: true,
    connection_verified: true,
    last_connection_test: daysAgo(20),
    created_at: daysAgo(120),
    updated_at: daysAgo(20),
    ...extra,
  };
}

function member(id: string, first: string, last: string, number: string) {
  return {
    id,
    organization_id: ORG,
    username: `${first}.${last}`.toLowerCase(),
    first_name: first,
    last_name: last,
    full_name: `${first} ${last}`,
    membership_number: number,
    status: 'active',
  };
}

const MEMBERS = [
  member('u-casey', 'Casey', 'Holloway', '214'),
  member('u-dana', 'Dana', 'Whitfield', '187'),
  member('u-jesse', 'Jesse', 'Navarro', '233'),
  member('u-riley', 'Riley', 'Ostrander', '241'),
  member('u-sam', 'Sam', 'Kettering', '156'),
];

function userMapping(id: string, externalId: string, name: string, internal?: (typeof MEMBERS)[number]) {
  return {
    id,
    provider_id: VS,
    organization_id: ORG,
    external_user_id: externalId,
    external_username: name.toLowerCase().replace(' ', '.'),
    external_email: `${name.toLowerCase().replace(' ', '.')}@mail.example.org`,
    external_name: name,
    internal_user_id: internal?.id,
    internal_user_name: internal?.full_name,
    is_mapped: Boolean(internal),
    auto_mapped: Boolean(internal),
    created_at: daysAgo(90),
    updated_at: daysAgo(90),
  };
}

function categoryMapping(id: string, name: string, internalId: string, internalName: string) {
  return {
    id,
    provider_id: VS,
    organization_id: ORG,
    external_category_id: `cat-${id}`,
    external_category_name: name,
    internal_category_id: internalId,
    internal_category_name: internalName,
    is_mapped: true,
    auto_mapped: false,
    created_at: daysAgo(90),
    updated_at: daysAgo(90),
  };
}

function staged(
  id: string,
  providerId: string,
  externalUser: string,
  userId: string | null,
  title: string,
  age: number
) {
  return {
    id,
    provider_id: providerId,
    organization_id: ORG,
    external_record_id: `rec-${id}`,
    external_user_id: externalUser,
    course_title: title,
    credit_hours: 2,
    completion_date: dayOnly(age),
    user_id: userId ?? undefined,
    import_status: 'pending',
    created_at: daysAgo(age),
    updated_at: daysAgo(age),
  };
}

const state = {
  providers: [
    provider(TS, daysAgo(0.03), {
      name: 'Target Solutions',
      provider_type: 'target_solutions',
      description: 'Online courses and assignments for every member',
      api_base_url: 'https://ts.example.com/api/',
      auto_sync_enabled: true,
      sync_interval_hours: 1,
      config: { review_time: '02:00' },
    }),
    provider(VS, daysAgo(0.4), {
      name: 'Vector Solutions',
      provider_type: 'vector_solutions',
      description: 'County fire academy classes',
      api_base_url: 'https://lms.example.net/api/v1',
      auto_sync_enabled: true,
      sync_interval_hours: 24,
    }),
  ],
  users: [
    userMapping('um-casey', 'VS-20417', 'Casey Holloway'),
    userMapping('um-morgan', 'VS-20533', 'Morgan Pike'),
    userMapping('um-dana', 'VS-18802', 'Dana Whitfield', MEMBERS[1]),
    userMapping('um-jesse', 'VS-19164', 'Jesse Navarro', MEMBERS[2]),
  ],
  imports: [
    staged('i1', VS, 'VS-20417', null, 'Hazardous Materials Awareness Refresher', 12),
    staged('i2', VS, 'VS-20417', null, 'Ladder Operations, Online Module', 70),
    staged('i3', VS, 'VS-18802', 'u-dana', 'Vehicle Extrication Fundamentals', 3),
    staged('i4', VS, 'VS-18802', 'u-dana', 'Bloodborne Pathogens Annual Review', 5),
    staged('i5', VS, 'VS-19164', 'u-jesse', 'Pump Operations, Drafting Practical', 8),
    staged('i6', VS, 'VS-20533', null, 'Rope Rescue, Knots and Anchors', 6),
    staged('i7', TS, 'TS-55102', null, 'Respiratory Protection Annual Fit Review', 2),
  ],
  syncs: [] as { provider: string; body: Record<string, unknown> }[],
  mappingPatches: [] as { mapping: string; body: Record<string, unknown> }[],
  importMatched: [] as string[],
};

const CATEGORIES = [
  categoryMapping('fire', 'Fire Suppression', 'c-fire', 'Fire Operations'),
  categoryMapping('ems', 'EMS Continuing Education', 'c-ems', 'EMS'),
  categoryMapping('hazmat', 'Hazardous Materials', 'c-hazmat', 'Hazmat'),
];

const COURSES = [
  {
    id: 'cm-extrication',
    provider_id: VS,
    organization_id: ORG,
    external_course_id: 'VS-EXT-101',
    external_course_name: 'Vehicle Extrication Fundamentals',
    internal_course_id: 'course-extrication',
    internal_course_name: 'Vehicle Extrication',
    is_mapped: true,
    members_completed: 9,
  },
];

/** Every External Training endpoint the Integrations tab reads or writes. */
async function external(route: Route) {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace(/^.*\/training\/external/, '');
  const query = new URL(request.url()).searchParams;
  const method = request.method();

  if (path === '/providers' && method === 'GET') return json(route, state.providers);

  const sync = path.match(/^\/providers\/([^/]+)\/sync$/);
  if (sync && method === 'POST') {
    const id = sync[1] ?? '';
    state.syncs.push({ provider: id, body: request.postDataJSON() as Record<string, unknown> });
    const target = state.providers.find((p) => p.id === id);
    if (target) target.last_sync_at = new Date().toISOString();
    return json(route, {
      sync_log_id: null,
      status: 'pending',
      message: 'Sync operation initiated. Check sync logs for progress.',
      records_fetched: 0,
      records_imported: 0,
      records_failed: 0,
    });
  }

  const userPatch = path.match(/^\/providers\/[^/]+\/user-mappings\/([^/]+)$/);
  if (userPatch && method === 'PATCH') {
    const body = request.postDataJSON() as { internal_user_id: string | null };
    state.mappingPatches.push({ mapping: userPatch[1] ?? '', body });
    const mapping = state.users.find((m) => m.id === userPatch[1]);
    if (!mapping) return json(route, { detail: 'User mapping not found' }, 404);
    const chosen = MEMBERS.find((m) => m.id === body.internal_user_id);
    Object.assign(mapping, {
      internal_user_id: chosen?.id,
      internal_user_name: chosen?.full_name,
      is_mapped: Boolean(chosen),
      auto_mapped: false,
      updated_at: new Date().toISOString(),
    });
    // As update_user_mapping does: the member's waiting records are imported
    // with the mapping, so they leave the queue.
    if (chosen) {
      for (const item of state.imports) {
        if (item.provider_id === VS && item.external_user_id === mapping.external_user_id) {
          item.user_id = chosen.id;
          item.import_status = 'imported';
        }
      }
    }
    return json(route, mapping);
  }

  if (path === `/providers/${VS}/imports/import-matched` && method === 'POST') {
    state.importMatched.push(VS);
    const matched = state.imports.filter((i) => i.provider_id === VS && i.import_status === 'pending' && i.user_id);
    for (const item of matched) item.import_status = 'imported';
    return json(route, { imported: matched.length, failed: 0 });
  }

  const imports = path.match(/^\/providers\/([^/]+)\/imports$/);
  if (imports && method === 'GET') {
    const status = query.get('status');
    return json(
      route,
      state.imports.filter((i) => i.provider_id === imports[1] && i.import_status === status)
    );
  }

  if (path === `/providers/${VS}/user-mappings`) return json(route, state.users);
  if (path === `/providers/${VS}/category-mappings`) return json(route, CATEGORIES);
  if (path === `/providers/${VS}/course-mappings`) return json(route, COURSES);
  if (/\/(user|category|course)-mappings$/.test(path)) return json(route, []);
  if (/\/sync-logs$/.test(path)) return json(route, []);
  return json(route, { detail: `Not mocked: ${method} ${path}` }, 404);
}

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/users', (route) => json(route, MEMBERS));
  await page.route('**/api/v1/training/categories**', (route) =>
    json(route, [
      { id: 'c-fire', organization_id: ORG, name: 'Fire Operations', active: true },
      { id: 'c-ems', organization_id: ORG, name: 'EMS', active: true },
      { id: 'c-hazmat', organization_id: ORG, name: 'Hazmat', active: true },
    ])
  );
  await page.route('**/api/v1/training/courses**', (route) =>
    json(route, [{ id: 'course-extrication', organization_id: ORG, name: 'Vehicle Extrication', active: true }])
  );
  await page.route(/\/api\/v1\/training\/external\//, external);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-training-02-external', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['training.view', 'training.manage'] });
  await mock(page);
  await page.goto('/training/admin?page=settings&tab=integrations');

  const main = page.getByRole('main');
  // A provider card is a plain div with no role; its h2 names it, so take the
  // nearest .card around that heading.
  const card = (name: string) =>
    main
      .getByRole('heading', { name, exact: true })
      .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " card ")][1]');
  const target = card('Target Solutions');
  const vector = card('Vector Solutions');
  await target.waitFor();
  await vector.waitFor();
  await settle(page);

  await recordShots(page, '16-training-02-external', async (shot) => {
    await shot('routes', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('providers', async () => {
      await centre(page, target);
      await expect(target.getByRole('img', { name: 'Connection verified' })).toBeVisible();
    });
    await shot('target', async () => {
      const schedule = target.getByText(/^Every 1h · review daily at 02:00$/);
      await centre(page, schedule);
    });
    await shot('sync', async () => {
      await tap(page, target.getByRole('button', { name: 'Sync Now' }));
      await expect.poll(() => state.syncs.length).toBe(1);
      expect(state.syncs[0]).toEqual({ provider: TS, body: { sync_type: 'incremental' } });
      await page.getByText('Sync operation initiated. Check sync logs for progress.').first().waitFor();
    });
    await shot('others', async () => {
      await centre(page, vector);
    });
    await shot('mappings', async () => {
      await tap(page, vector.getByRole('button', { name: 'Mappings', exact: true }));
      const dialog = page.getByRole('dialog', { name: 'Mappings - Vector Solutions' });
      await dialog.getByText('Fire Suppression', { exact: true }).waitFor();
      await settle(page);
      await tap(page, dialog.getByRole('tab', { name: /^Users \(2 unmapped\)$/ }));
      await dialog.getByText('Casey Holloway', { exact: true }).waitFor();
    });
    await shot('map', async () => {
      const dialog = page.getByRole('dialog', { name: 'Mappings - Vector Solutions' });
      const select = dialog.getByRole('combobox', { name: 'Member for Casey Holloway' });
      await choose(page, select, 'u-casey');
      await expect.poll(() => state.mappingPatches.length).toBe(1);
      expect(state.mappingPatches[0]).toEqual({ mapping: 'um-casey', body: { internal_user_id: 'u-casey' } });
      await page.getByText("Casey Holloway's training now imports for Casey Holloway").first().waitFor();
      await expect(dialog.getByRole('tab', { name: /^Users \(1 unmapped\)$/ })).toBeVisible();
    });
    await shot('queue', async () => {
      const dialog = page.getByRole('dialog', { name: 'Mappings - Vector Solutions' });
      await tap(page, dialog.getByRole('button', { name: 'Close', exact: true }));
      await dialog.waitFor({ state: 'detached' });
      await tap(page, main.getByRole('tab', { name: 'Import Queue' }));
      const queue = main.getByRole('region', { name: 'Vector Solutions', exact: true });
      await queue.waitFor();
      await settle(page);
      // Casey's two records left with the mapping; Dana's, Jesse's and
      // Morgan's are still waiting.
      await expect(queue.getByText('Hazardous Materials Awareness Refresher')).toHaveCount(0);
      await expect(queue.getByText('Vehicle Extrication Fundamentals')).toBeVisible();
      await centre(page, queue);
    });
    await shot('import', async () => {
      const queue = main.getByRole('region', { name: 'Vector Solutions', exact: true });
      await tap(page, queue.getByRole('button', { name: 'Import matching pending records for Vector Solutions' }));
      await expect.poll(() => state.importMatched).toEqual([VS]);
      await page.getByText('Imported 3 records').first().waitFor();
      await expect(queue.getByText('Vehicle Extrication Fundamentals')).toHaveCount(0);
      await expect(queue.getByText('Rope Rescue, Knots and Anchors')).toBeVisible();
    });
  });
});
