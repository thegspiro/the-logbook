import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { ID, SCREEN, mock, session } from '../16-training-01-events/events';

/**
 * Training Officer Part 2, the August 14 insert for Training Events — linking
 * a session to a training program, on a landscape tablet.
 *
 * Last night's drill from 16-training-01-events, with attendance still open:
 * Edit training details opens the whole Training Info step. The officer picks
 * the Recruit School program, whose preview line says what finalizing will
 * advance, then its Phase 2, steps through to Review and saves (the PATCH is
 * asserted to carry both ids), and the event's Training details card names
 * the program and phase. Every name is invented.
 */

const STAMP = '2026-09-01T15:00:00Z';
const PROGRAM = {
  id: 'prg-recruit',
  organization_id: 'org-1',
  name: 'Recruit School',
  code: 'RS-26',
  version: 1,
  structure_type: 'phases',
  enrolled_count: 6,
  allows_concurrent_enrollment: false,
  warning_days_before: 30,
  is_template: false,
  active: true,
  recert_enabled: false,
  created_at: STAMP,
  updated_at: STAMP,
};
const PHASES = ['Orientation', 'Fireground Skills', 'Live Fire'].map((name, i) => ({
  id: `ph-${i + 1}`,
  program_id: PROGRAM.id,
  phase_number: i + 1,
  name,
  requires_manual_advancement: false,
  created_at: STAMP,
  updated_at: STAMP,
}));

const links = { program_id: null as string | null, phase_id: null as string | null };
const patches: Record<string, unknown>[] = [];

// Registered after the drill's own routes, so these answer first.
async function mockLinks(page: Page) {
  await page.route('**/api/v1/training/programs/programs**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith(`/${PROGRAM.id}/phases`)) return json(route, PHASES);
    return json(route, [PROGRAM]);
  });
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/training/sessions/by-event/${ID}`),
    (route) => {
      if (new URL(route.request().url()).pathname.endsWith('/approval')) return route.fallback();
      return json(route, { ...session(), ...links });
    }
  );
  await page.route(
    (url) => url.pathname === `/api/v1/events/${ID}`,
    (route) => {
      const req = route.request();
      if (req.method() === 'PATCH') {
        const body = req.postDataJSON() as { training_details?: { program_id?: string; phase_id?: string } };
        patches.push(body);
        links.program_id = body.training_details?.program_id ?? links.program_id;
        links.phase_id = body.training_details?.phase_id ?? links.phase_id;
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-training-03-links', async ({ page }) => {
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
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  await mockLinks(page);
  await page.goto(`/events/${ID}`);

  const main = page.getByRole('main');
  const card = main
    .locator('div.card', { has: page.getByRole('heading', { name: 'Training details', exact: true }) })
    .last();
  await card.getByText('SAR-210 - Primary and Secondary Search').waitFor({ timeout: 15_000 });
  const edit = card.getByRole('link', { name: 'Edit training details' });
  await centre(page, edit);
  await settle(page);

  await recordShots(page, '16-training-03-links', async (shot) => {
    await shot(
      'open',
      async () => {
        await page.waitForTimeout(800);
      },
      async () => {
        await tap(page, edit);
        await page.waitForURL(`**/events/${ID}/edit?step=training`);
        await main.getByRole('heading', { name: /Training Information/ }).waitFor();
        await settle(page);
      }
    );
    const program = main.getByLabel('Training Program');
    await shot('step', async () => {
      await expect(main.getByText('Locked except Counts toward attendance')).toHaveCount(0);
      await centre(page, main.getByRole('heading', { name: 'Connect to Requirements & Programs' }));
      await expect(main.getByLabel('Requirement', { exact: true })).toHaveValue('req-hours');
    });
    await shot('program', async () => {
      await centre(page, program);
      await program.selectOption(PROGRAM.id);
      await main
        .getByText('Attendance will advance "Annual Training Hours" for members enrolled in Recruit School.')
        .waitFor();
      await page.waitForTimeout(600);
    });
    await shot('phase', async () => {
      const phase = main.getByLabel('Program Phase');
      await phase.waitFor();
      await phase.selectOption('ph-2');
      await page.waitForTimeout(600);
    });
    await shot('save', async () => {
      await tap(page, main.getByRole('button', { name: 'Next', exact: true }));
      await main.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Next', exact: true }));
      const save = main.getByRole('button', { name: 'Save Changes' });
      await save.waitFor();
      await settle(page);
      // The Review step is taller here than with the step locked: bring Save up.
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => patches.length).toBe(1);
      expect(patches[0]?.training_details).toMatchObject({ program_id: PROGRAM.id, phase_id: 'ph-2' });
      await page.waitForURL(`**/events/${ID}`);
      const row = card.getByText('Recruit School · Phase 2: Fireground Skills');
      await row.waitFor();
      await settle(page);
      await centre(page, row);
    });
    await shot('checked', async () => {
      await centre(page, card.getByText('Annual Training Hours'));
      await page.waitForTimeout(1500);
    });
  });
});
