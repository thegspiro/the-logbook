import { outreachGuide } from '../../lib/outreach';
import { centre, choose, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 12 — "Show Your Impact".
 *
 * The year's figures, the prevention work by ZIP code, a goal of three hundred
 * smoke alarms, and the page to hand to the council. The street map behind the
 * ZIP codes is a plain sheet: the recording does not load OpenStreetMap.
 */

outreachGuide(
  '20-outreach-12-impact',
  'community outreach: show your impact',
  '/events/admin?tab=community',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const heading = page.getByRole('heading', {
      name: 'Outreach Impact',
      level: 2,
    });
    const people = page.getByRole('group', { name: 'People reached' });

    await top(heading);
    await shot('hook', async () => undefined);
    await shot('figures', async () => {
      await tap(page, page.getByRole('button', { name: 'Last 12 months' }));
      await beat(0.8);
      await tap(page, page.getByRole('button', { name: 'This year' }));
      for (const name of ['Events held', 'People reached', 'Member hours', 'Requests completed']) {
        await ring(page.getByRole('group', { name }));
        await beat(1);
      }
    });
    await shot('trick', async () => undefined);
    await shot('counted', () => ring(people.getByText(/counted/)));

    const crr = page.getByRole('heading', { name: 'Community risk reduction' });
    const show = page.getByRole('button', { name: 'Show map' });
    await shot('work', async () => {
      await top(crr);
      await beat(3);
      await top(show, 500);
    });
    await shot(
      'map',
      async () => {
        await tap(page, show);
        await page.locator('.leaflet-tile-loaded').first().waitFor({ state: 'attached' });
        await top(page.locator('.leaflet-container'), 120);
        await page.waitForTimeout(600);
      },
      async () => {
        await open('/events/admin?tab=settings');
        await top(page.getByRole('button', { name: 'Outreach Goals' }), 150);
      }
    );

    const form = page.getByRole('form', { name: 'Add a goal for 2026' });
    await shot('goals', async () => {
      await tap(page, page.getByRole('button', { name: 'Outreach Goals' }));
      await form.waitFor();
      await beat(1);
      await centre(page, form);
    });
    await shot(
      'alarms',
      async () => {
        const figure = form.getByRole('combobox', { name: 'Figure' });
        const alarms = figure.locator('optgroup[label="Smoke alarm install"] option', { hasText: 'Alarms installed' });
        await choose(page, figure, (await alarms.getAttribute('value')) ?? '');
        await type(form.getByRole('spinbutton', { name: 'Target' }), '300');
        await tap(page, form.getByRole('button', { name: 'Add goal' }));
        const added = page.getByRole('listitem', { name: /Alarms installed/i });
        await added.waitFor();
        await centre(page, added);
        await ring(added);
      },
      async () => {
        await open('/events/admin?tab=overview');
        await page
          .getByRole('group', { name: 'Goals for 2026' })
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(500);
      }
    );
    await shot(
      'pace',
      () => ring(page.getByRole('group', { name: 'Goals for 2026' })),
      async () => {
        await open('/events/admin?tab=community');
        await top(heading);
      }
    );

    await shot(
      'print',
      async () => {
        const print = page.getByRole('link', { name: /Print summary/ });
        await centre(page, print);
        await ring(print);
        await beat(1.5);
        await open('/events/admin/community/print?period=year');
        await beat(1.5);
        await page.mouse.wheel(0, 500);
      },
      async () => {
        await open('/events/admin?tab=community');
        await top(heading);
      }
    );
    await shot('csv', async () => {
      const csv = page.getByRole('button', { name: /Export CSV/ });
      await centre(page, csv);
      await ring(csv);
    });
  }
);
