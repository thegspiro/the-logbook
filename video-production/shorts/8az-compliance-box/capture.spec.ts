import { test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AZ — "Your Department Already Has a Compliance Box".
 *
 * On a phone. As an administrator: Communications → Suggestion Boxes, where
 * the seeded Compliance box (`COMPLIANCE_BOX_NAME` in suggestion_service.py)
 * is reviewed by the Compliance Officer position, which nobody holds yet.
 * Members Admin → Jordan Reyes → Manage Positions → Compliance Officer → Save
 * Changes; the PUT carries the position (asserted).
 *
 * Then Jordan's own phone: signed in as Jordan, with only the member baseline
 * permissions, Suggestions shows a Review tab, because `review/summary` now
 * reports Jordan a reviewer — the server decides that from the position, not
 * from any permission. The reload that signs Jordan in happens off camera.
 * Every name and report is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const STAMP = '2025-01-01T00:00:00Z';
const role = (
  id: string,
  name: string,
  slug: string,
  description: string,
  priority: number,
  permissions: string[]
) => ({
  id,
  organization_id: 'org-1',
  name,
  slug,
  description,
  permissions,
  is_system: true,
  priority,
  created_at: STAMP,
  updated_at: STAMP,
  mirrors_rank: false,
  kind: 'system',
});

const MEMBER = role('pos-member', 'Member', 'member', 'Every member of the department', 10, ['events.view']);
const CHIEF = role('pos-chief', 'Fire Chief', 'fire_chief', 'Leads the department', 100, ['*']);
const TRAINING = role('pos-training', 'Training Officer', 'training_officer', 'Runs the training calendar', 60, [
  'training.manage',
]);
const COMPLIANCE = role(
  'pos-compliance',
  'Compliance Officer',
  'compliance_officer',
  'Compliance records, attestations, annual compliance reporting, and compliance concerns',
  60,
  ['training.manage']
);
const SECRETARY = role('pos-secretary', 'Secretary', 'secretary', 'Keeps the minutes and records', 70, []);
const ROLES = [MEMBER, CHIEF, COMPLIANCE, SECRETARY, TRAINING];

const JORDAN = 'member-jordan';
const person = (id: string, first: string, last: string, number: string, roles: (typeof MEMBER)[]) => ({
  id,
  organization_id: 'org-1',
  username: `${first[0] ?? ''}${last}`.toLowerCase(),
  email: `${first}.${last}@your-department.invalid`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  membership_number: number,
  status: 'active',
  is_active: true,
  membership_type: 'active',
  member_status: 'regular',
  member_class: 'operational',
  station: 'Station 1',
  roles,
});

let jordanRoles = [MEMBER];
let assigned: string[] | null = null;
const members = () => [
  person('member-pat', 'Pat', 'Morgan', '001', [MEMBER, CHIEF]),
  person('member-dana', 'Dana', 'Smith', '014', [MEMBER, SECRETARY]),
  person(JORDAN, 'Jordan', 'Reyes', '027', jordanRoles),
  person('member-casey', 'Casey', 'Lin', '033', [MEMBER, TRAINING]),
];

const box = (id: string, name: string, description: string, reviewer: typeof MEMBER, submissions: number) => ({
  id,
  name,
  description,
  anonymityMode: 'allowed',
  followUpEnabled: true,
  publicBoardEnabled: false,
  intakeQuestions: [],
  isActive: true,
  reviewerPositions: [{ id: reviewer.id, name: reviewer.name }],
  reviewerMembers: [],
  watcherPositions: [],
  watcherMembers: [],
  submissionCount: submissions,
});

const BOXES = [
  box(
    'box-compliance',
    'Compliance',
    'Report a compliance concern: a policy, safety, training-record or regulatory issue. Reviewed by the Compliance Officer.',
    COMPLIANCE,
    2
  ),
  box('box-ideas', 'Station & training ideas', 'Ideas for drills, the station and the trucks.', TRAINING, 7),
];

const REPORTS = [
  ['rep-1', 'SCBA fit tests overdue on B shift'],
  ['rep-2', 'Hose test records missing for 2025'],
].map(([id, title]) => ({
  id,
  boxId: 'box-compliance',
  boxName: 'Compliance',
  title,
  isAnonymous: true,
  submitterName: null,
  disposition: 'new',
  messageCount: 0,
  attachmentCount: 0,
  createdAt: STAMP,
  timestampPrecision: 'day',
}));

let asJordan = false;

async function mockDepartment(page: Page) {
  await page.route('**/api/v1/suggestions/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1\/suggestions/, '');
    if (path === '/admin/boxes') return json(route, BOXES);
    if (path === '/admin/reviewer-options')
      return json(route, { positions: ROLES.map((r) => ({ id: r.id, name: r.name })), members: [] });
    if (path === '/boxes') return json(route, BOXES);
    if (path === '/review/summary')
      return json(
        route,
        asJordan
          ? { isReviewer: true, openCount: REPORTS.length, boxes: [BOXES[0]] }
          : { isReviewer: false, openCount: 0, boxes: [] }
      );
    if (path === '/review')
      return json(route, { items: asJordan ? REPORTS : [], total: asJordan ? REPORTS.length : 0 });
    if (path === '/mine') return json(route, []);
    if (path === '/board') return json(route, []);
    if (path.startsWith('/pick-options')) return json(route, []);
    return json(route, { detail: 'Not mocked' }, 404);
  });
  await page.route('**/api/v1/roles', (route) => json(route, ROLES));
  await page.route('**/api/v1/users/with-roles**', (route) => json(route, members()));
  await page.route(`**/api/v1/users/${JORDAN}/roles`, (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    assigned = (route.request().postDataJSON() as { role_ids: string[] }).role_ids;
    jordanRoles = ROLES.filter((r) => assigned?.includes(r.id));
    return json(route, { user_id: JORDAN, username: 'jreyes', full_name: 'Jordan Reyes', roles: jordanRoles });
  });
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8az-compliance-box', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  await signIn(page, { permissions: ['suggestions.manage', 'members.view', 'members.manage', 'users.view'] });
  await mockDepartment(page);
  await prepare(page);

  await page.goto('/communications/suggestion-boxes');
  const compliance = seen(page.locator('li').filter({ hasText: 'Reviewers: Compliance Officer' }));
  await compliance.waitFor();
  await settle(page);

  await recordShots(page, '8az-compliance-box', async (shot) => {
    await shot('box', async () => {
      await centre(page, compliance);
      await page.waitForTimeout(3000);
    });
    await shot('assign', async () => {
      const manage = seen(page.getByRole('button', { name: 'Manage positions for Jordan Reyes' }));
      // A page.goto reloads the app; the box list holds while it boots.
      await offCamera(async () => {
        await page.goto('/members/admin');
        await manage.waitFor();
        await settle(page);
      });
      await page.waitForTimeout(600);
      await centre(page, manage);
      await tap(page, manage);
      const dialog = page.getByRole('dialog');
      const box = dialog.getByRole('checkbox', { name: /Compliance Officer/ });
      await box.waitFor();
      await centre(page, box);
      await tap(page, box);
      await page.waitForTimeout(700);
      const save = dialog.getByRole('button', { name: 'Save Changes' });
      await tap(page, save);
      await dialog.waitFor({ state: 'hidden' });
      if (!assigned?.includes(COMPLIANCE.id)) throw new Error('Compliance Officer was not assigned');
      await centre(page, seen(page.getByRole('button', { name: 'Manage positions for Jordan Reyes' })));
      await page.waitForTimeout(800);
      // Jordan's own phone: signing in as Jordan reloads the app.
      await offCamera(async () => {
        asJordan = true;
        await page.route('**/api/v1/auth/me', (route) =>
          json(route, {
            ...TEST_USER,
            id: JORDAN,
            username: 'jreyes',
            email: 'jordan.reyes@your-department.invalid',
            first_name: 'Jordan',
            last_name: 'Reyes',
            permissions: ['events.view'],
          })
        );
        await page.goto('/suggestions');
        await seen(page.getByRole('tab', { name: /Review/ })).waitFor();
        await settle(page);
      });
    });
    await shot('review', async () => {
      const tab = seen(page.getByRole('tab', { name: /Review/ }));
      await page.waitForTimeout(1200);
      await tap(page, tab);
      await seen(page.getByText(REPORTS[0]?.title ?? '')).waitFor();
      await page.waitForTimeout(2500);
    });
  });
});
