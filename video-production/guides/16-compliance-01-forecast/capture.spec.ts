import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../15-skills-01-sheet/skills';

/**
 * Training Officer Part 2, Chapter 3 — "Compliance Reporting: the Forecast",
 * on a landscape tablet.
 *
 * A training officer opens Compliance Reporting and its Forecast tab. Six
 * members are graded today and 30, 60 and 90 days out, each coloured by the
 * standing the server sent; Riley Park slides from compliant to
 * non-compliant with nothing expiring, and the expiring-certificate card
 * totals the last column (asserted). Every name and number is invented.
 */

const SCREEN = { width: 1180, height: 820 };

type Standing = 'compliant' | 'at_risk' | 'non_compliant' | 'not_applicable';

function member(
  id: string,
  name: string,
  figures: [number, Standing][],
  certs: string[] = [],
  due: { name: string; days_until_due: number }[] = []
) {
  const [now, d30, d60, d90] = figures as [
    [number, Standing],
    [number, Standing],
    [number, Standing],
    [number, Standing],
  ];
  return {
    user_id: id,
    user_name: name,
    current_compliance_percentage: now[0],
    current_standing: now[1],
    forecast_30_days: d30[0],
    forecast_30_standing: d30[1],
    forecast_60_days: d60[0],
    forecast_60_standing: d60[1],
    forecast_90_days: d90[0],
    forecast_90_standing: d90[1],
    at_risk_requirements: due,
    expiring_certifications: certs.map((c) => ({ name: c })),
  };
}

const MEMBERS = [
  member('u-1', 'Avery Brooks', [
    [100, 'compliant'],
    [100, 'compliant'],
    [100, 'compliant'],
    [100, 'compliant'],
  ]),
  member(
    'u-2',
    'Riley Park',
    [
      [92, 'compliant'],
      [78, 'at_risk'],
      [71, 'at_risk'],
      [58, 'non_compliant'],
    ],
    [],
    [{ name: 'Annual Hours', days_until_due: 34 }]
  ),
  member(
    'u-3',
    'Jordan Small',
    [
      [100, 'compliant'],
      [100, 'compliant'],
      [86, 'compliant'],
      [86, 'compliant'],
    ],
    ['CPR / BLS Provider']
  ),
  member(
    'u-4',
    'Kara Smithers',
    [
      [83, 'at_risk'],
      [83, 'at_risk'],
      [67, 'non_compliant'],
      [67, 'non_compliant'],
    ],
    ['EMT-Basic', 'Hazmat Operations']
  ),
  member('u-5', 'Sam Ortiz', [
    [100, 'compliant'],
    [100, 'compliant'],
    [100, 'compliant'],
    [100, 'compliant'],
  ]),
  member('u-6', 'Dana Smiley', [
    [75, 'at_risk'],
    [75, 'at_risk'],
    [75, 'at_risk'],
    [63, 'non_compliant'],
  ]),
];

const REPORT = {
  members: MEMBERS,
  averages: {
    current: { pct: 91.7, standing: 'compliant' },
    days_30: { pct: 89.3, standing: 'at_risk' },
    days_60: { pct: 82.3, standing: 'at_risk' },
    days_90: { pct: 79.0, standing: 'at_risk' },
  },
};

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/reports/compliance-forecast', (route) => json(route, REPORT));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-compliance-01-forecast', async ({ page }) => {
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
  await signIn(page, { permissions: ['training.view', 'training.manage', 'compliance.manage'] });
  await mock(page);
  await page.goto('/training/admin?page=compliance&tab=forecast');

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'Predictive Compliance Forecast' });
  await heading.waitFor();
  await settle(page);
  const table = main.getByRole('table');
  const riley = table.getByRole('row', { name: /Riley Park/ });
  const certs = main.getByText('Certs Expiring in 90 Days');
  await expect(riley).toContainText('92.0%');
  await expect(riley).toContainText('58.0%');

  await recordShots(page, '16-compliance-01-forecast', async (shot) => {
    await shot('area', async () => {
      await centre(
        page,
        main
          .getByRole('link', { name: /Annual Report/ })
          .or(main.getByRole('button', { name: /Annual Report/ }))
          .first()
      );
    });
    await shot('forecast', async () => {
      await centre(page, heading);
    });
    await shot('more', async () => {
      await centre(page, table);
    });
    await shot('rows', async () => {
      await centre(page, riley);
    });
    await shot('colours', async () => {
      await centre(page, main.getByText('30 Days').first());
    });
    await shot('certs', async () => {
      await centre(page, certs);
      await expect(certs.locator('xpath=../..')).toContainText('3');
      await page.waitForTimeout(1200);
      await centre(page, table.getByRole('row', { name: /Kara Smithers/ }));
    });
    await shot('use', async () => {
      await page.waitForTimeout(800);
    });
    await shot('configure', async () => {
      await centre(page, main.getByRole('button', { name: 'Configure' }));
    });
  });
});
